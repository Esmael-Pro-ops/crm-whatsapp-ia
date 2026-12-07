// Service worker del CRM: enseña los avisos que manda el servidor y, al tocarlos, abre la página.
// No guarda nada en caché: el CRM necesita internet para tener los datos al día.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (evento) => evento.waitUntil(self.clients.claim()));

// Las páginas van siempre a la red (sin caché). Sin conexión, una página sencilla en vez del error del
// navegador. Chrome en Android pide este manejador para ofrecer «Instalar app».
self.addEventListener("fetch", (evento) => {
  if (evento.request.mode !== "navigate") return;
  evento.respondWith(
    fetch(evento.request).catch(
      () =>
        new Response(
          '<!doctype html><html lang="pt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sem internet</title><body style="font-family:sans-serif;padding:24px;color:#102040"><h1 style="font-size:20px">Sem internet</h1><p>Não há ligação neste momento. Volta a tentar daqui a pouco.</p><button onclick="location.reload()" style="padding:12px 16px;border-radius:10px;border:0;background:#102040;color:#fff;font-size:16px">Tentar de novo</button></body></html>',
          { headers: { "Content-Type": "text/html; charset=utf-8" } },
        ),
    ),
  );
});

self.addEventListener("push", (evento) => {
  let aviso = { titulo: "Novidades", cuerpo: "", url: "/" };
  try {
    aviso = { ...aviso, ...evento.data.json() };
  } catch {
    if (evento.data) aviso.cuerpo = evento.data.text();
  }
  evento.waitUntil(
    self.registration.showNotification(aviso.titulo, {
      body: aviso.cuerpo,
      tag: aviso.tag,
      renotify: Boolean(aviso.tag),
      icon: "/icones/icone-192.png",
      badge: "/icones/badge-96.png",
      data: { url: aviso.url },
    }),
  );
});

self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const destino = new URL(evento.notification.data?.url || "/", self.location.origin).href;
  evento.waitUntil(
    (async () => {
      const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const mismaApp = ventanas.find((v) => new URL(v.url).pathname.split("/")[1] === new URL(destino).pathname.split("/")[1]);
      if (mismaApp) {
        await mismaApp.focus();
        return mismaApp.navigate(destino).catch(() => undefined);
      }
      return self.clients.openWindow(destino);
    })(),
  );
});
