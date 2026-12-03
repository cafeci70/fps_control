(function () {
    if (window.__fpsControlLoaded) return;
    window.__fpsControlLoaded = true;

    var fpsKey = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

    function notify(fps) {
        try {
            chrome.runtime.sendMessage({ type: 'applyFps', fps: fps, key: fpsKey }).catch(function () {});
        } catch (e) {
            // El contexto de la extensión puede haberse invalidado tras recargar o actualizar
        }
    }

    chrome.storage.local.get('fps', function (data) {
        if (data && data.fps > 0) {
            notify(data.fps);
        }
    });

    chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === 'local' && changes.fps !== undefined) {
            notify(changes.fps.newValue || 0);
        }
    });
})();
