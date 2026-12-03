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

    if (!_toString.call(raf).includes('[native code]')) {
        return;
    }

    // Actualiza o restaura un Proxy ya instalado usando la clave secreta, sin postMessage ni propiedades marcadoras
    if (k) {
        try {
            const probe = _ReflectApply(raf, window, [{ [k]: f }]);
            if (probe === -1) {
                return;
            }
        } catch (e) {
            // El requestAnimationFrame nativo lanza TypeError -> aún no está parcheado
        }
    }

    if (f <= 0) return;

    const rafDesc = _getDesc(rafHost, 'requestAnimationFrame');
    const cafDesc = _getDesc(cafHost, 'cancelAnimationFrame');
    if (rafDesc && !rafDesc.writable && !rafDesc.configurable) return;
    if (cafDesc && !cafDesc.writable && !cafDesc.configurable) return;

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
            if (rafHost.requestAnimationFrame === rafProxy) {
                _defineProp(rafHost, 'requestAnimationFrame', { ...rafDesc, value: raf });
            }
            if (cafHost.cancelAnimationFrame === cafProxy) {
                _defineProp(cafHost, 'cancelAnimationFrame', { ...cafDesc, value: caf });
            }
            if (toStringProxy && Function.prototype.toString === toStringProxy) {
                _defineProp(Function.prototype, 'toString', { ...toStringDesc, value: _toString });
            }
        } catch (e) {
            // Ignorar si las propiedades quedaron bloqueadas
        }
    }

    const rafProxy = new Proxy(raf, {
        apply(target, thisArg, args) {
            if (
                k &&
                args.length === 1 &&
                args[0] &&
                typeof args[0] === 'object' &&
                _hasOwn.call(args[0], k)
            ) {
                const v = args[0][k];
                if (v > 0) {
                    delay = 1000 / v;
                } else {
                    restore();
                }
                return -1;
            }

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

    if (toStringDesc && (toStringDesc.writable || toStringDesc.configurable)) {
        toStringProxy = new Proxy(_toString, {
            apply(target, thisArg, args) {
                if (spoofed.has(thisArg)) {
                    return spoofed.get(thisArg);
                }
                return _ReflectApply(target, thisArg, args);
            }
        });
        spoofed.set(rafProxy, 'function requestAnimationFrame() { [native code] }');
        spoofed.set(cafProxy, 'function cancelAnimationFrame() { [native code] }');
        spoofed.set(toStringProxy, 'function toString() { [native code] }');
    }

    try {
        _defineProp(rafHost, 'requestAnimationFrame', { ...rafDesc, value: rafProxy });
        _defineProp(cafHost, 'cancelAnimationFrame', { ...cafDesc, value: cafProxy });
        if (toStringProxy) {
            _defineProp(Function.prototype, 'toString', { ...toStringDesc, value: toStringProxy });
        }
    } catch (e) {
        restore();
    }
}
