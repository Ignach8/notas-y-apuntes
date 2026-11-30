# Notas y Apuntes

Cuaderno digital tipo OneNote que funciona en **PC con Windows, Android y tablet** (incluida Huawei con M-Pencil), con tus notas guardadas en **tu Google Drive**.

- Libretas → Secciones → Páginas, con búsqueda en todas las notas.
- Texto con teclado: negrita, títulos, listas, casillas de tarea, resaltado, imágenes (también pegar con Ctrl+V).
- Lápiz con presión, resaltador, borrador, lazo (mover, cambiar color, borrar) y deshacer/rehacer.
- **Escribir→Texto** (estilo Nebo): escribes a mano en un panel y se convierte en texto dentro de la nota.
- **Lazo → Convertir a texto**: rodeas lo que escribiste a mano en la página y se convierte en texto.
- **PDF**: los importas (botón, arrastrar o "Abrir con…" en Windows) y escribes encima con el lápiz.
- Fondo liso, con renglones o cuadriculado. Zoom.
- Funciona sin internet; al volver la conexión se sube a Drive.

Es una sola app web instalable (PWA): el mismo código sirve para las tres plataformas, sin tiendas de aplicaciones.

---

## Paso 1. Publicar la app (gratis, 2 minutos)

La app tiene que estar en una dirección `https://` para instalarse y conectarse a Google.

**Opción fácil — Netlify Drop**
1. Entra en https://app.netlify.com/drop (crea una cuenta gratis si te la pide).
2. Arrastra la carpeta **`notas y apuntes`** entera a la página.
3. Te dará una dirección como `https://nombre-aleatorio.netlify.app`. En "Site settings" puedes cambiarle el nombre.
4. Cuando cambies archivos, vuelve a arrastrar la carpeta en "Deploys".

(Alternativa: GitHub Pages, subiendo la carpeta a un repositorio.)

## Paso 2. Crear el Client ID de Google (una sola vez)

1. Entra en https://console.cloud.google.com/ con tu cuenta de Google y crea un proyecto (p. ej. "Notas y Apuntes").
2. Menú **APIs y servicios → Biblioteca** → busca **Google Drive API** → **Habilitar**.
3. **APIs y servicios → Pantalla de consentimiento de OAuth** (o "Google Auth Platform"):
   - Tipo de usuario: **Externo**. Nombre de la app: "Notas y Apuntes". Tu correo como contacto.
   - En **Público / Usuarios de prueba**, añade tu propio correo de Google.
   - (Opcional) Pulsa **Publicar app** para que no caduque el acceso de prueba. El permiso que usa la app (`drive.file`, sólo los archivos que crea la propia app) no requiere verificación de Google.
4. **APIs y servicios → Credenciales → Crear credenciales → ID de cliente de OAuth**:
   - Tipo: **Aplicación web**.
   - **Orígenes de JavaScript autorizados**: añade tu dirección del paso 1 (p. ej. `https://nombre-aleatorio.netlify.app`) y también `http://localhost:8080` si quieres probar en el PC.
   - No hace falta "URI de redirección".
5. Copia el **ID de cliente** (termina en `.apps.googleusercontent.com`).
6. Pégalo en la app: **Ajustes (icono ⚙ arriba a la izquierda) → Client ID de Google → Conectar con Google Drive**.
   También puedes pegarlo en `config.js` antes de publicar, así no tendrás que pegarlo en cada dispositivo.

La app crea en tu Drive una carpeta **"Notas y Apuntes"** con tus libretas, secciones, páginas, PDF e imágenes.
No borres ni edites esos archivos a mano.

## Paso 3. Instalar en cada dispositivo

**PC con Windows (Edge o Chrome)**: abre tu dirección → icono de "Instalar aplicación" en la barra de direcciones (o menú ⋯ → Aplicaciones → Instalar). Queda en el menú Inicio como una app normal y aparece en "Abrir con…" para los PDF.

**Android (Chrome)**: abre la dirección → menú ⋮ → **Instalar aplicación / Agregar a pantalla de inicio**.

**Tablet Huawei (sin servicios de Google)**:
- Funciona en el navegador; no necesita los servicios de Google del sistema. Lo recomendado es instalar **Chrome** (desde la AppGallery/Petal o el APK oficial) o usar **Huawei Browser** → menú → **Añadir a la pantalla de inicio**.
- Inicia sesión con Google desde **Conectar Drive** como en cualquier web.
- Con el **M-Pencil**: en cuanto la app detecta el lápiz, el dedo sólo desplaza la página y no raya (puedes cambiarlo en Ajustes).

En cada dispositivo pulsa **Conectar Drive** una vez y listo: lo que escribas en uno aparece en los demás.

---

## Cómo se usa

| Herramienta | Para qué |
|---|---|
| **T** Texto | Escribir con el teclado. Barra de formato debajo. |
| Lápiz / Resaltador | Escribir y dibujar a mano. Colores y grosor en la barra. |
| Borrador | Toca o pasa sobre un trazo para borrarlo entero. La goma de los lápices que la tengan también funciona. |
| Lazo | Rodea trazos → **Convertir a texto**, aplicar color, borrar, o arrástralos para moverlos. |
| **Escribir→Texto** | Panel inferior: escribe palabra a palabra; se inserta sola donde está el cursor ("Insertar automático") o elige otra opción de las propuestas. |
| PDF / Imagen | Insertar archivos. Un PDF va a una página nueva (o a la actual si está vacía). |
| Fondo | Liso → renglones → cuadrícula. |

Atajos en el PC: Ctrl+S guardar y sincronizar · Ctrl+Z / Ctrl+Y deshacer y rehacer en modo lápiz · Supr borra la selección del lazo · Esc cierra paneles.

## Cosas a tener en cuenta

- **Sesión de Google**: por seguridad, Google da acceso por 1 hora. Si el botón de arriba dice **"Reconectar Drive"**, púlsalo (es un clic, no vuelve a pedir contraseña). Mientras tanto todo se sigue guardando en el dispositivo.
- **Conversión de escritura a texto**: usa el reconocimiento de escritura de Google, por lo que necesita internet y envía los trazos que conviertes a ese servicio. Escribir y dibujar a mano funciona siempre sin conexión.
- **Si editas la misma página en dos dispositivos a la vez**, queda la versión guardada más tarde.
- **En el móvil** la página se ve entera y reducida (como una hoja); usa los botones de zoom para ampliar.
- Las notas eliminadas se marcan como borradas (no se eliminan físicamente de Drive).

## Probar en el PC sin publicar

Con Python instalado, en esta carpeta:

```
python -m http.server 8080
```

y abre http://localhost:8080 .

## Archivos

- `index.html`, `css/app.css` — interfaz.
- `js/app.js` — lógica principal (libretas, páginas, herramientas).
- `js/ink.js` — lápiz, borrador, lazo. `js/hwpad.js` + `js/handwriting.js` — escritura a texto.
- `js/pdf.js` — PDF (usa pdf.js). `js/drive.js` — sincronización con Drive. `js/db.js` — almacenamiento local.
- `config.js` — Client ID de Google. `sw.js` + `manifest.webmanifest` — instalación y uso sin conexión.
