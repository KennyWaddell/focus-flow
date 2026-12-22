# Focus Flow

Lector rápido **RSVP / ORP** (Rapid Serial Visual Presentation) 100% offline, ligero y sin dependencias de compilación, pensado para funcionar fluido incluso en equipos con recursos limitados (2 GB de RAM, HDD) y dispositivos móviles.

## Capturas

| Inicio | Lector RSVP y contexto | Ajustes y atajos |
| :---: | :---: | :---: |
| ![Pantalla de inicio](assets/screenshots/home.png) | ![Lector RSVP](assets/screenshots/reader.png) | ![Ajustes](assets/screenshots/settings.png) |

## Características

- **Formatos soportados:** `.txt`, `.md` (con limpieza básica de Markdown), `.epub` (con tabla de contenidos navegable `nav` / `toc.ncx` y detección de DRM) y `.pdf` (lectura página a página con `pdf.js` local y detección de PDFs escaneados o cifrados).
- **Motor RSVP / ORP:** pivote rojo alineado sobre el núcleo de cada palabra (ignorando puntuación envolvente), 4 perfiles de pausa (**Suave**, **Normal**, **Marcada** y **Muy marcada**) y tiempo estimado restante (ETA) calculado según tus WPM y el perfil activo.
- **Vista de contexto:** panel interactivo del párrafo actual donde puedes hacer clic en cualquier palabra para saltar directo en RSVP.
- **Audio ambiental y TTS opcional:** ruido marrón suave o lluvia sutil sintetizados con Web Audio API (0 bytes de descarga, apagado por defecto), más lectura en voz alta opcional con `window.speechSynthesis` si el navegador dispone de voces locales.
- **Personalización y almacenamiento local:** 3 temas (**Oscuro**, **Claro**, **Cálido**), 6 fuentes del sistema (`24px`–`96px`), idioma **ES/EN** y persistencia híbrida en `localStorage` (ajustes) + `IndexedDB` (progreso y lecturas recientes, sin duplicar tus archivos).
- **PWA offline:** Service Worker (`sw.js`) con caché local y manifiesto (`manifest.webmanifest`), sin CDN externos ni analítica.

## Atajos de teclado

| Tecla | Acción |
| :--- | :--- |
| `Space` | Iniciar / Pausar |
| `↑` / `↓` | Subir / bajar velocidad (`±25 WPM`) |
| `←` / `→` | Palabra anterior / siguiente |
| `Alt` / `Ctrl` / `Shift` + `←` / `→` | Párrafo anterior / siguiente |
| `V` | Mostrar / ocultar vista de contexto |
| `R` | Volver al inicio del documento |
| `M` | Activar / silenciar audio ambiental |
| `F` | Pantalla completa |
| `Esc` | Cerrar paneles abiertos |

## Ejecutar en local

Los Service Workers y Web Workers requieren servirse por HTTP/HTTPS (no `file://`):

```bash
python3 -m http.server 8080
```

Luego abre `http://localhost:8080/` en tu navegador.

## Estructura del proyecto

- `index.html` — Estructura principal y política CSP restrictiva.
- `styles.css` — CSS puro Mobile-First con temas y controles accesibles.
- `js/app.js` — Orquestador de interfaz, eventos y persistencia.
- `js/engine.js` — Motor RSVP, cálculo ORP y perfiles de pausa.
- `js/parser-worker.js` — Web Worker para `.txt`/`.md` por bloques y descompresión selectiva `.epub`.
- `js/epub-adapter.js` — Extracción segura de texto XHTML con `DOMParser` y `TreeWalker`.
- `js/pdf-adapter.js` — Adaptador página a página sobre `pdf.js` con `page.cleanup()`.
- `js/storage.js` — Capa `localStorage` + `IndexedDB` con degradación a modo solo RAM.
- `js/ambient.js` — Sintetizador de audio ambiental con Web Audio API.
- `js/tts.js` — Lector opcional con Web Speech API.
- `js/i18n.js` — Diccionarios ES/EN.
- `sw.js` y `manifest.webmanifest` — Soporte PWA offline.

## Licencias

- **Focus Flow** se distribuye bajo licencia **GPLv3** ([LICENSE](LICENSE)).
- Incluye librerías de terceros en `lib/` con sus licencias originales compatibles:
  - **JSZip** (`MIT` / `GPLv3`) — [lib/JSZIP-LICENSE.md](lib/JSZIP-LICENSE.md)
  - **PDF.js** (`Apache 2.0`) — [lib/pdfjs/LICENSE](lib/pdfjs/LICENSE)

---

Proyecto abierto hecho por [Kenny Waddell](https://github.com/KennyWaddell/).
