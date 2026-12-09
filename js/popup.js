window.addEventListener('DOMContentLoaded', async function () {
    var statusBox = document.getElementById('statusBox');
    var statusTitle = document.getElementById('statusTitle');
    var statusDetail = document.getElementById('statusDetail');
    var controls = document.getElementById('controls');
    var enabledCheckbox = document.getElementById('fpsEnabled');
    var fpsSlider = document.getElementById('fpsSlider');
    var fpsValueLabel = document.getElementById('fpsValue');

    var pageSupported = false;
    var currentPageName = 'esta página';

    function getPageName(tab) {
        if (!tab || !tab.url) return 'esta página';
        try {
            var parsed = new URL(tab.url);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                return parsed.hostname.replace(/^www\./i, '') || 'esta página';
            }
            if (parsed.protocol === 'file:') {
                return 'archivo local';
            }
            return parsed.protocol + '//' + (parsed.hostname || '');
        } catch (e) {
            return 'esta página';
        }
    }

    function formatPageLabel() {
        return currentPageName === 'esta página' ? 'esta página' : '"' + currentPageName + '"';
    }

    function setStatus(type, title, detail) {
        statusBox.className = 'status' + (type ? ' ' + type : '');
        statusTitle.textContent = title;
        statusDetail.textContent = detail || '';
        statusDetail.style.display = detail ? 'block' : 'none';
    }

    function updateLabel(value) {
        fpsValueLabel.textContent = value;
    }

    function updateActiveStatus() {
        if (!pageSupported) return;
        var pageLabel = formatPageLabel();
        if (enabledCheckbox.checked) {
            setStatus('ok', 'Control de FPS disponible', 'Limitando a ' + fpsSlider.value + ' FPS en ' + pageLabel + '.');
        } else {
            setStatus('ok', 'Control de FPS disponible', 'Puedes activar el límite de FPS en ' + pageLabel + '.');
        }
    }

    function checkFpsCapability() {
        if (typeof window.requestAnimationFrame !== 'function' || typeof window.cancelAnimationFrame !== 'function') {
            return { supported: false, reason: 'no_raf' };
        }
        var getHost = function (prop) {
            if (Object.prototype.hasOwnProperty.call(window, prop)) return window;
            if (typeof Window !== 'undefined' && Window.prototype && Object.prototype.hasOwnProperty.call(Window.prototype, prop)) {
                return Window.prototype;
            }
            return window;
        };
        var isModifiable = function (prop) {
            var host = getHost(prop);
            var desc = Object.getOwnPropertyDescriptor(host, prop);
            if (!desc) return Object.isExtensible(host);
            return Boolean(desc.writable || desc.configurable);
        };
        if (!isModifiable('requestAnimationFrame') || !isModifiable('cancelAnimationFrame')) {
            return { supported: false, reason: 'locked_raf' };
        }
        return { supported: true };
    }

    function getRestrictedUrlReason(url) {
        if (!url) {
            return 'No se puede acceder a esta pestaña.';
        }
        var lower = url.toLowerCase();
        if (
            lower.startsWith('chrome://') ||
            lower.startsWith('edge://') ||
            lower.startsWith('about:') ||
            lower.startsWith('chrome-extension://') ||
            lower.startsWith('devtools://') ||
            lower.startsWith('view-source:') ||
            lower.startsWith('chrome-search://')
        ) {
            return 'Las páginas internas del navegador no permiten controlar los FPS.';
        }
        if (
            lower.startsWith('https://chrome.google.com/webstore') ||
            lower.startsWith('https://chromewebstore.google.com') ||
            lower.startsWith('https://microsoftedge.microsoft.com/addons')
        ) {
            return 'La tienda de extensiones bloquea la ejecución de scripts.';
        }
        return null;
    }

    function getReasonMessage(reason) {
        switch (reason) {
            case 'no_raf':
                return 'Esta página no utiliza requestAnimationFrame.';
            case 'locked_raf':
                return 'requestAnimationFrame está bloqueado en esta página.';
            default:
                return 'Esta página no es compatible con el control de FPS.';
        }
    }

    async function inspectActiveTab() {
        try {
            var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            var tab = tabs && tabs[0];
            currentPageName = getPageName(tab);
            var errorTitle = 'No se pueden controlar los FPS en ' + formatPageLabel();

            if (!tab || tab.id === undefined) {
                setStatus('error', errorTitle, 'No se encontró una pestaña activa.');
                return;
            }

            if (tab.discarded) {
                setStatus('error', errorTitle, 'La pestaña está suspendida. Recárgala primero.');
                return;
            }

            var urlReason = getRestrictedUrlReason(tab.url);
            if (urlReason) {
                setStatus('error', errorTitle, urlReason);
                return;
            }

            if (tab.url && tab.url.toLowerCase().startsWith('file://')) {
                var allowedFile = await new Promise(function (resolve) {
                    chrome.extension.isAllowedFileSchemeAccess(resolve);
                });
                if (!allowedFile) {
                    setStatus(
                        'error',
                        errorTitle,
                        'Activa "Permitir acceso a URLs de archivos" en los detalles de la extensión.'
                    );
                    return;
                }
            }

            var results = await chrome.scripting.executeScript({
                target: { tabId: tab.id, allFrames: true },
                world: 'MAIN',
                func: checkFpsCapability
            });

            var supportedFrame = results && results.find(function (r) {
                return r && r.result && r.result.supported;
            });

            if (supportedFrame) {
                pageSupported = true;
                controls.classList.remove('disabled');
                enabledCheckbox.disabled = false;
                fpsSlider.disabled = !enabledCheckbox.checked;

                // Asegura que el content script esté activo aunque la pestaña estuviera abierta antes de instalar o recargar
                chrome.scripting.executeScript({
                    target: { tabId: tab.id, allFrames: true },
                    files: ['js/content.js']
                }).catch(function () {});

                updateActiveStatus();
            } else {
                var mainResult = results && results[0] && results[0].result;
                var reason = mainResult ? mainResult.reason : null;
                setStatus('error', errorTitle, getReasonMessage(reason));
            }
        } catch (err) {
            setStatus(
                'error',
                'No se pueden controlar los FPS en ' + formatPageLabel(),
                'Esta página está protegida o restringida por el navegador.'
            );
        }
    }

    chrome.storage.local.get('fps', function (data) {
        var fps = (data && data.fps) || 0;
        enabledCheckbox.checked = fps > 0;
        if (fps > 0) {
            fpsSlider.value = fps.toString();
        }
        fpsSlider.disabled = true;
        updateLabel(fpsSlider.value);
        inspectActiveTab();
    });

    enabledCheckbox.addEventListener('change', function () {
        if (!pageSupported) return;
        fpsSlider.disabled = !enabledCheckbox.checked;
        var fps = enabledCheckbox.checked ? parseInt(fpsSlider.value, 10) : 0;
        chrome.storage.local.set({ fps: fps });
        updateActiveStatus();
    });

    fpsSlider.addEventListener('input', function () {
        updateLabel(fpsSlider.value);
        if (!pageSupported) return;
        if (enabledCheckbox.checked) {
            var fps = parseInt(fpsSlider.value, 10);
            chrome.storage.local.set({ fps: fps });
            updateActiveStatus();
        }
    });
});
