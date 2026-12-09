chrome.runtime.onMessage.addListener((message, sender) => {
    if (message && message.type === 'applyFps' && sender.tab && sender.tab.id !== undefined) {
        const target = sender.frameId !== undefined
            ? { tabId: sender.tab.id, frameIds: [sender.frameId] }
            : { tabId: sender.tab.id, allFrames: true };
        chrome.scripting.executeScript({
            target: target,
            world: 'MAIN',
            func: patch,
            args: [message.fps, message.key || '']
        }).catch(() => {
            // El frame o la pestaña pudo haber navegado a otra página o estar restringido
        });
    }
});

function patch(f, k) {
    if (typeof window.requestAnimationFrame !== 'function' || typeof window.cancelAnimationFrame !== 'function') {
        return;
    }

    const _ReflectApply = Reflect.apply;
    const _ReflectGet = Reflect.get;
    const _hasOwn = Object.prototype.hasOwnProperty;
    const _defineProp = Object.defineProperty;
    const _getDesc = Object.getOwnPropertyDescriptor;
    const _toString = Function.prototype.toString;

    const getHost = (prop) => {
        if (_hasOwn.call(window, prop)) return window;
        if (typeof Window !== 'undefined' && Window.prototype && _hasOwn.call(Window.prototype, prop)) {
            return Window.prototype;
        }
        return window;
    };

    const rafHost = getHost('requestAnimationFrame');
    const cafHost = getHost('cancelAnimationFrame');
    const raf = rafHost.requestAnimationFrame;
    const caf = cafHost.cancelAnimationFrame;

    if (typeof raf !== 'function' || typeof caf !== 'function') {
        return;
    }

    // Actualiza o restaura un Proxy ya instalado usando la clave secreta, sin postMessage ni propiedades marcadoras
    if (k) {
        try {
            const ctrl = raf[k];
            if (typeof ctrl === 'function') {
                ctrl(f);
                return;
            }
        } catch (e) {
            // Ignorar si leer la propiedad lanza error
        }
    }

    if (f <= 0) return;

    const isModifiable = (host, desc) => {
        if (!desc) return Object.isExtensible(host);
        return Boolean(desc.writable || desc.configurable);
    };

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

    const rafDesc = _getDesc(rafHost, 'requestAnimationFrame');
    const cafDesc = _getDesc(cafHost, 'cancelAnimationFrame');
    if (!isModifiable(rafHost, rafDesc) || !isModifiable(cafHost, cafDesc)) return;

    const _setTimeout = window.setTimeout.bind(window);
    const _clearTimeout = window.clearTimeout.bind(window);
    const _now = performance.now.bind(performance);
    const _random = Math.random;
    const _call = Function.prototype.call;
    const pend = new Map();

    let delay = 1000 / f;
    let last = 0;

    // Inicializa los IDs secuenciales estrictamente por encima de cualquier ID nativo previo de rAF
    let nextId = 1;
    try {
        const seed = _call.call(raf, window, () => {});
        _call.call(caf, window, seed);
        if (typeof seed === 'number' && seed >= 1) {
            nextId = seed + 1;
        }
    } catch (e) {
        // Valor de respaldo en 1
    }

    const toStringDesc = _getDesc(Function.prototype, 'toString');
    let toStringProxy = null;
    const spoofed = new WeakMap();

    function restore() {
        try {
            restoreProp(rafHost, 'requestAnimationFrame', rafDesc, rafProxy);
            restoreProp(cafHost, 'cancelAnimationFrame', cafDesc, cafProxy);
            if (toStringProxy) {
                restoreProp(Function.prototype, 'toString', toStringDesc, toStringProxy);
            }
        } catch (e) {
            // Ignorar si las propiedades quedaron bloqueadas
        }
    }

    const rafProxy = new Proxy(raf, {
        get(target, prop, receiver) {
            if (k && prop === k) {
                return (v) => {
                    if (v > 0) {
                        delay = 1000 / v;
                    } else {
                        restore();
                    }
                };
            }
            return _ReflectGet(target, prop, receiver);
        },
        apply(target, thisArg, args) {

            if (thisArg !== undefined && thisArg !== window) {
                return _ReflectApply(target, thisArg, args);
            }

            if (args.length === 0 || typeof args[0] !== 'function') {
                return _ReflectApply(target, thisArg, args);
            }

            if (delay <= 0) {
                return _ReflectApply(target, thisArg, args);
            }

            const cb = args[0];
            const id = nextId++;
            const now = _now();
            const wait = delay - (now - last) + (_random() * 4 - 2);

            if (wait <= 0) {
                last = now;
                const realId = _call.call(raf, window, cb);
                pend.set(id, { realId: realId, tid: null });
                _call.call(raf, window, () => pend.delete(id));
                return id;
            }

            const entry = { realId: null, tid: null };
            entry.tid = _setTimeout(() => {
                last = _now();
                entry.tid = null;
                entry.realId = _call.call(raf, window, cb);
                _call.call(raf, window, () => pend.delete(id));
            }, wait);
            pend.set(id, entry);
            return id;
        }
    });

    const cafProxy = new Proxy(caf, {
        apply(target, thisArg, args) {
            if (thisArg !== undefined && thisArg !== window) {
                return _ReflectApply(target, thisArg, args);
            }
            if (args.length === 0) {
                return _ReflectApply(target, thisArg, args);
            }
            const id = args[0];
            const entry = pend.get(id);
            if (entry) {
                if (entry.tid !== null) {
                    _clearTimeout(entry.tid);
                }
                if (entry.realId !== null) {
                    _call.call(caf, window, entry.realId);
                }
                pend.delete(id);
                return undefined;
            }
            return _ReflectApply(target, thisArg, args);
        }
    });

    if (isModifiable(Function.prototype, toStringDesc)) {
        toStringProxy = new Proxy(_toString, {
            apply(target, thisArg, args) {
                if (spoofed.has(thisArg)) {
                    return spoofed.get(thisArg);
                }
                return _ReflectApply(target, thisArg, args);
            }
        });
        let rafStr = 'function requestAnimationFrame() { [native code] }';
        let cafStr = 'function cancelAnimationFrame() { [native code] }';
        let toStrStr = 'function toString() { [native code] }';
        try { rafStr = _toString.call(raf); } catch (e) {}
        try { cafStr = _toString.call(caf); } catch (e) {}
        try { toStrStr = _toString.call(_toString); } catch (e) {}
        spoofed.set(rafProxy, rafStr);
        spoofed.set(cafProxy, cafStr);
        spoofed.set(toStringProxy, toStrStr);
    }

    try {
        installProp(rafHost, 'requestAnimationFrame', rafDesc, rafProxy);
        installProp(cafHost, 'cancelAnimationFrame', cafDesc, cafProxy);
        if (toStringProxy) {
            installProp(Function.prototype, 'toString', toStringDesc, toStringProxy);
        }
    } catch (e) {
        restore();
    }
}
