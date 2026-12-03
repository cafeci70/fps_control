# fps_control

Extensión de navegador (Manifest V3) que permite **limitar los FPS** en cualquier página web compatible para probar el rendimiento de un juego o aplicación ante bajas tasas de fotogramas.

## ¿Qué hace?

Intercepta `requestAnimationFrame` en la página y lo retrasa para simular un límite de FPS configurable. Es útil para:

- Probar cómo se comporta un juego con rendimiento bajo.
- Investigar caídas de FPS o frames perdidos.
- Comprobar si una aplicación "aguanta" el estrés de bajos fotogramas.

## Características

- Funciona en **cualquier página web compatible** (`<all_urls>`), incluyendo todos sus iframes.
- **Detección automática de compatibilidad** al abrir el popup: muestra el **nombre de dominio** de la página actual (por ejemplo, `youtube.com`) e indica si permite controlar los FPS o el motivo si no es posible.
- Activar/desactivar el límite de FPS desde el popup.
- Slider configurable entre 10 y 60 FPS (en pasos de 5).
- El límite se guarda en `chrome.storage.local` y persiste entre sesiones.
- Funciona incluso en pestañas que ya estaban abiertas antes de instalar o recargar la extensión.
- **Implementación robusta y discreta**: utiliza `Proxy` y `WeakMap` sobre `Window.prototype` sin propiedades marcadoras ni `window.postMessage`.

## Instalación

1. Clona o descarga este repositorio.
2. Abre `chrome://extensions` en Chrome.
3. Activa el **modo desarrollador** (esquina superior derecha).
4. Haz clic en **"Cargar descomprimida"** y selecciona la carpeta del proyecto (`fps_control`).
5. La extensión aparecerá en la barra de herramientas.

## Uso

1. Abre la página donde quieras limitar los FPS.
2. Haz clic en el icono de la extensión.
3. Verifica el estado en la parte superior del popup:
   - **Control de FPS disponible** (verde): muestra el dominio actual y permite activar la casilla **"Activar límite de FPS"** y ajustar el slider (10–60 FPS). El límite se aplica automáticamente.
   - **No se pueden controlar los FPS** (rojo): muestra el dominio actual y el motivo por el cual la página no es compatible, manteniendo los controles deshabilitados.
4. Para desactivar el límite, desmarca la casilla **"Activar límite de FPS"**.

## Compatibilidad

### Navegadores compatibles

- **Google Chrome**
- **Microsoft Edge**
- **Brave**
- **Opera / Opera GX**

### Páginas compatibles

Al abrir el popup, la extensión comprueba si es posible controlar los FPS en la pestaña actual (o en alguno de sus iframes). No se pueden controlar los FPS en:

- Páginas internas del navegador (`chrome://`, `edge://`, `about:`, `chrome-extension://`, `devtools://`, `view-source:`).
- La tienda de extensiones (Chrome Web Store / Edge Add-ons).
- Archivos locales (`file://`) si no está activada la opción **"Permitir acceso a URLs de archivos"** en los detalles de la extensión (`chrome://extensions`).
- Páginas que no utilizan `requestAnimationFrame` o donde `requestAnimationFrame` ya fue modificado o bloqueado por la propia página.
- Pestañas suspendidas (*discarded*) hasta que se recarguen.

## Estructura del proyecto

```
├── manifest.json          Configuración de la extensión (MV3, permisos y <all_urls>)
├── popup.html             Interfaz del popup (indicador de estado, checkbox y slider)
├── js/
│   ├── background.js      Inyecta el limitador de FPS mediante Proxy en el mundo MAIN
│   ├── content.js         Detecta cambios de configuración y los propaga al background
│   └── popup.js           Verifica compatibilidad de la pestaña y gestiona los controles
└── img/
    ├── icon-34.png        Icono de la barra de herramientas
    └── icon-128.png       Icono de la extensión
```

## Cómo funciona

1. Al abrir el popup, `popup.js` inspecciona la pestaña activa, extrae su dominio y ejecuta una verificación en el mundo `MAIN` de todos sus frames para comprobar si `requestAnimationFrame` es nativo y modificable.
2. Si la página es compatible, se habilitan los controles y se asegura que `content.js` esté activo en la pestaña.
3. El popup guarda el valor de FPS en `chrome.storage.local`.
4. `content.js` detecta los cambios de configuración y los envía al service worker (`background.js`) junto con una clave aleatoria opaca única por frame en el mundo `ISOLATED`.
5. `background.js` reemplaza `requestAnimationFrame` y `cancelAnimationFrame` en `Window.prototype` (y enmascara `Function.prototype.toString` mediante `Proxy` + `WeakMap`) para retrasar las llamadas según el FPS configurado, preservando el stack original del callback y evitando colisiones de IDs.
6. Las actualizaciones de FPS se envían directamente al `Proxy` usando la clave secreta sin usar `window.postMessage` ni propiedades visibles.
7. Al desactivar (`0` FPS), se restauran `requestAnimationFrame`, `cancelAnimationFrame` y `Function.prototype.toString` originales.

## Notas

- Los frames reales dependen del rendimiento del equipo: si el equipo no alcanza los FPS configurados, verás los FPS reales, no el límite.
