(function () {
    if (window.__fpsControlLoaded) {
        if (typeof window.__fpsControlSync === 'function') {
            window.__fpsControlSync();
        }
        return;
    }
    window.__fpsControlLoaded = true;

    var fpsKey = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

    function notify(fps) {
        try {
            var res = chrome.runtime.sendMessage({ type: 'applyFps', fps: fps, key: fpsKey });
            if (res && typeof res.catch === 'function') {
                res.catch(function () {});
            }
        } catch (e) {
            // El contexto de la extensión puede haberse invalidado tras recargar o actualizar
        }
    }

    function sync() {
        chrome.storage.local.get('fps', function (data) {
            if (data && data.fps > 0) {
                notify(data.fps);
            }
        });
    }

    window.__fpsControlSync = sync;
    sync();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', sync, { once: true });
    }

    chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === 'local' && changes.fps !== undefined) {
            notify(changes.fps.newValue || 0);
        }
    });
})();
