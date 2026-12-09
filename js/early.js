(function () {
    const ADOPT = Symbol.for('__r_a_f_0');

    const _ReflectApply = Reflect.apply;
    const _ReflectGet = Reflect.get;
    const _hasOwn = Object.prototype.hasOwnProperty;
    const _defineProp = Object.defineProperty;
    const _getDesc = (typeof Reflect !== 'undefined' && Reflect.getOwnPropertyDescriptor)
        ? Reflect.getOwnPropertyDescriptor
        : Object.getOwnPropertyDescriptor;
    const _isExtensible = Object.isExtensible;
    const _toString = Function.prototype.toString;
    const _call = Function.prototype.call;
    const _now = performance.now.bind(performance);
    const _min = Math.min;
    const _max = Math.max;
    const _round = Math.round;

    const _Map = Map;
    const _mGet = Map.prototype.get;
    const _mSet = Map.prototype.set;
    const _mHas = Map.prototype.has;
    const _mDel = Map.prototype.delete;
    const _mClear = Map.prototype.clear;
    const _mEntries = Map.prototype.entries;
    const _mSize = _getDesc(Map.prototype, 'size').get;

    const _WeakMap = WeakMap;
    const _wmHas = WeakMap.prototype.has;
    const _wmGet = WeakMap.prototype.get;
    const _wmSet = WeakMap.prototype.set;

    const _strSplit = String.prototype.split;
    const _strIncludes = String.prototype.includes;
    const _strStartsWith = String.prototype.startsWith;
    const _arrJoin = Array.prototype.join;
    const _arrPush = Array.prototype.push;
    const _reTest = RegExp.prototype.test;
    const _Error = Error;
    const _anonFrameRe = /^\s+at (?:Object\.apply|forwardApply) \(<anonymous>:\d+:\d+\)$/;

    const ownUrl = (() => {
        try {
            const s = new _Error().stack || '';
            const lines = _call.call(_strSplit, s, '\n');
            for (let i = 1; i < lines.length; i++) {
                const m = lines[i].match(/\(([^)]+?):\d+:\d+\)/) || lines[i].match(/at\s+([^\s)]+?):\d+:\d+/);
                if (m && m[1]) return m[1];
            }
        } catch (e) {}
        return null;
    })();

    const isExtUrl = !!(ownUrl && _call.call(_strStartsWith, ownUrl, 'chrome-extension://'));

    function stripOwnFrame(err) {
        if (!err) return;
        try {
            const s = err.stack;
            if (typeof s !== 'string') return;
            const lines = _call.call(_strSplit, s, '\n');
            const kept = [lines[0]];
            for (let i = 1; i < lines.length; i++) {
                const line = lines[i];
                if (isExtUrl) {
                    if (_call.call(_strIncludes, line, ownUrl)) continue;
                } else if (_call.call(_reTest, _anonFrameRe, line)) {
                    continue;
                }
                _call.call(_arrPush, kept, line);
            }
            if (kept.length !== lines.length) {
                err.stack = _call.call(_arrJoin, kept, '\n');
            }
        } catch (e) {}
    }

    function forwardApply(target, thisArg, args) {
        try {
            return _ReflectApply(target, thisArg, args);
        } catch (err) {
            stripOwnFrame(err);
            throw err;
        }
    }

    const getHost = (prop) => {
        if (_call.call(_hasOwn, window, prop)) return window;
        if (typeof Window !== 'undefined' && Window.prototype && _call.call(_hasOwn, Window.prototype, prop)) {
            return Window.prototype;
        }
        return window;
    };

    const rafHost = getHost('requestAnimationFrame');
    const cafHost = getHost('cancelAnimationFrame');
    const curRaf = rafHost.requestAnimationFrame;
    const curCaf = cafHost.cancelAnimationFrame;
    if (typeof curRaf !== 'function' || typeof curCaf !== 'function') return;

    const isModifiable = (host, desc) => (!desc ? _isExtensible(host) : Boolean(desc.writable || desc.configurable));
    const rafDesc = _getDesc(rafHost, 'requestAnimationFrame');
    const cafDesc = _getDesc(cafHost, 'cancelAnimationFrame');
    if (!isModifiable(rafHost, rafDesc) || !isModifiable(cafHost, cafDesc)) return;

    const installProp = (host, prop, desc, proxy) => {
        if (desc && 'value' in desc) {
            _defineProp(host, prop, { ...desc, value: proxy });
        } else {
            _defineProp(host, prop, {
                value: proxy,
                writable: true,
                enumerable: desc ? !!desc.enumerable : true,
                configurable: true
            });
        }
    };

    const restoreProp = (host, prop, desc, proxy) => {
        if (host[prop] !== proxy) return;
        if (desc) {
            _defineProp(host, prop, desc);
        } else {
            delete host[prop];
        }
    };

    const pending = new _Map();
    const inFlight = new _Map();
    let delay = 0;
    let vsyncMs = 1000 / 60;
    let lastGateTs = 0;
    let lastVsync = 0;
    let nextFrameTime = 0;
    let openUntil = 0;
    let gateScheduled = false;
    let gateRafId = null;
    let hits = 0;
    let boundKey = '';
    let adopted = false;

    let nextId = 1;
    try {
        const seed = _call.call(curRaf, window, () => {});
        _call.call(curCaf, window, seed);
        if (typeof seed === 'number' && seed >= 1) {
            nextId = seed + 1;
        }
    } catch (e) {}

    const toStringDesc = _getDesc(Function.prototype, 'toString');
    let toStringProxy = null;
    const spoofed = new _WeakMap();

    function pruneInFlight(now) {
        if (_call.call(_mSize, inFlight) <= 16) return;
        for (const [id, info] of _call.call(_mEntries, inFlight)) {
            if (info.expireAt < now) {
                _call.call(_mDel, inFlight, id);
            }
        }
    }

    function dispatchPending(expireAt) {
        const entries = [];
        for (const pair of _call.call(_mEntries, pending)) {
            _call.call(_arrPush, entries, pair);
        }
        _call.call(_mClear, pending);
        for (let i = 0; i < entries.length; i++) {
            const id = entries[i][0];
            const cb = entries[i][1];
            const realId = _call.call(curRaf, window, cb);
            _call.call(_mSet, inFlight, id, { realId: realId, expireAt: expireAt });
        }
    }

    function gate(ts) {
        gateScheduled = false;
        gateRafId = null;

        if (lastGateTs > 0) {
            const dt = ts - lastGateTs;
            if (dt >= 3 && dt <= 25) {
                vsyncMs = vsyncMs * 0.8 + dt * 0.2;
            }
        }
        lastGateTs = ts;
        lastVsync = ts;

        if (_call.call(_mSize, pending) === 0) return;

        if (delay <= 0) {
            dispatchPending(ts + vsyncMs * 2);
            return;
        }

        const nextVsync = ts + vsyncMs;
        if (nextFrameTime === 0) {
            nextFrameTime = nextVsync + delay;
            openUntil = nextVsync - _min(2, vsyncMs * 0.25);
            dispatchPending(nextVsync + vsyncMs);
            return;
        }

        if (nextVsync + 0.5 < nextFrameTime) {
            gateScheduled = true;
            gateRafId = _call.call(curRaf, window, gate);
            return;
        }

        nextFrameTime += delay;
        if (nextVsync - nextFrameTime > delay) {
            nextFrameTime = nextVsync + delay;
        }
        openUntil = nextVsync - _min(2, vsyncMs * 0.25);
        dispatchPending(nextVsync + vsyncMs);
    }

    function flushPendingToNative() {
        if (gateScheduled && gateRafId !== null) {
            _call.call(curCaf, window, gateRafId);
            gateScheduled = false;
            gateRafId = null;
        }
        if (_call.call(_mSize, pending) > 0) {
            dispatchPending(_now() + vsyncMs * 2);
        }
    }

    function restoreProps(forceCaf) {
        try {
            const rafWasOurs = rafHost.requestAnimationFrame === rafProxy;
            restoreProp(rafHost, 'requestAnimationFrame', rafDesc, rafProxy);
            if (rafWasOurs || forceCaf) {
                restoreProp(cafHost, 'cancelAnimationFrame', cafDesc, cafProxy);
            }
            if (toStringProxy && (rafWasOurs || forceCaf)) {
                restoreProp(Function.prototype, 'toString', toStringDesc, toStringProxy);
            }
        } catch (e) {}
    }

    const controller = {
        set(v) {
            if (v > 0) {
                const nextDelay = 1000 / v;
                if (delay !== nextDelay) {
                    delay = nextDelay;
                    nextFrameTime = 0;
                    openUntil = 0;
                }
            } else {
                delay = 0;
                nextFrameTime = 0;
                openUntil = 0;
                flushPendingToNative();
                restoreProps(false);
            }
        },
        isActive() {
            if (hits > 0) return true;
            try {
                const before = hits;
                const curW = window.requestAnimationFrame;
                const curC = window.cancelAnimationFrame;
                if (typeof curW === 'function' && typeof curC === 'function') {
                    const sid = _call.call(curW, window, () => {});
                    _call.call(curC, window, sid);
                }
                return hits > before;
            } catch (e) {
                return false;
            }
        },
        teardown() {
            delay = 0;
            nextFrameTime = 0;
            openUntil = 0;
            flushPendingToNative();
            restoreProps(true);
        }
    };

    function adopt(newKey) {
        if (adopted) return null;
        adopted = true;
        boundKey = newKey || '';
        return controller;
    }

    const rafProxy = new Proxy(curRaf, {
        get(target, prop, receiver) {
            if (boundKey && prop === boundKey) return controller;
            if (!adopted && prop === ADOPT) return adopt;
            return _ReflectGet(target, prop, receiver);
        },
        apply(target, thisArg, args) {
            hits++;
            if (thisArg !== undefined && thisArg !== window) {
                return forwardApply(target, thisArg, args);
            }
            if (args.length === 0 || typeof args[0] !== 'function') {
                return forwardApply(target, thisArg, args);
            }
            if (delay <= 0) {
                return forwardApply(target, thisArg, args);
            }

            const cb = args[0];
            const now = _now();
            pruneInFlight(now);

            if (lastVsync === 0 || now - lastVsync > vsyncMs * 3) {
                lastVsync = now;
            } else if (now - lastVsync >= vsyncMs * 0.6) {
                const steps = _round((now - lastVsync) / vsyncMs);
                lastVsync += _max(1, steps) * vsyncMs;
            }
            const estNext = lastVsync + vsyncMs;

            const id = nextId++;

            if (now < openUntil) {
                const realId = _call.call(curRaf, window, cb);
                _call.call(_mSet, inFlight, id, { realId: realId, expireAt: estNext + vsyncMs });
                return id;
            }

            if (nextFrameTime === 0 || estNext + 0.5 >= nextFrameTime) {
                if (nextFrameTime === 0 || estNext - nextFrameTime > delay) {
                    nextFrameTime = estNext + delay;
                } else {
                    nextFrameTime += delay;
                }
                openUntil = estNext - _min(2, vsyncMs * 0.25);
                const realId = _call.call(curRaf, window, cb);
                _call.call(_mSet, inFlight, id, { realId: realId, expireAt: estNext + vsyncMs });
                return id;
            }

            _call.call(_mSet, pending, id, cb);
            if (!gateScheduled) {
                gateScheduled = true;
                gateRafId = _call.call(curRaf, window, gate);
            }
            return id;
        }
    });

    const cafProxy = new Proxy(curCaf, {
        get(target, prop, receiver) {
            if (boundKey && prop === boundKey) return controller;
            if (!adopted && prop === ADOPT) return adopt;
            return _ReflectGet(target, prop, receiver);
        },
        apply(target, thisArg, args) {
            if (thisArg !== undefined && thisArg !== window) {
                return forwardApply(target, thisArg, args);
            }
            if (args.length === 0) {
                return forwardApply(target, thisArg, args);
            }
            const id = args[0];
            if (_call.call(_mDel, pending, id)) {
                if (_call.call(_mSize, pending) === 0 && gateScheduled && gateRafId !== null) {
                    _call.call(curCaf, window, gateRafId);
                    gateScheduled = false;
                    gateRafId = null;
                }
                return undefined;
            }
            if (_call.call(_mHas, inFlight, id)) {
                const info = _call.call(_mGet, inFlight, id);
                _call.call(_mDel, inFlight, id);
                if (info && info.realId !== null) {
                    _call.call(curCaf, window, info.realId);
                }
                return undefined;
            }
            return forwardApply(target, thisArg, args);
        }
    });

    if (isModifiable(Function.prototype, toStringDesc)) {
        toStringProxy = new Proxy(_toString, {
            apply(target, thisArg, args) {
                if (_call.call(_wmHas, spoofed, thisArg)) {
                    return _call.call(_wmGet, spoofed, thisArg);
                }
                return forwardApply(target, thisArg, args);
            }
        });
        let rafStr = 'function requestAnimationFrame() { [native code] }';
        let cafStr = 'function cancelAnimationFrame() { [native code] }';
        let toStrStr = 'function toString() { [native code] }';
        try { rafStr = _call.call(_toString, curRaf); } catch (e) {}
        try { cafStr = _call.call(_toString, curCaf); } catch (e) {}
        try { toStrStr = _call.call(_toString, _toString); } catch (e) {}
        _call.call(_wmSet, spoofed, rafProxy, rafStr);
        _call.call(_wmSet, spoofed, cafProxy, cafStr);
        _call.call(_wmSet, spoofed, toStringProxy, toStrStr);
    }

    try {
        installProp(rafHost, 'requestAnimationFrame', rafDesc, rafProxy);
        installProp(cafHost, 'cancelAnimationFrame', cafDesc, cafProxy);
        if (toStringProxy) {
            installProp(Function.prototype, 'toString', toStringDesc, toStringProxy);
        }
    } catch (e) {
        controller.teardown();
    }
})();
