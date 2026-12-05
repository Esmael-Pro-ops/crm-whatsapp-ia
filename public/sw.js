// Service worker del CRM: enseña los avisos que manda el servidor y, al tocarlos, abre la página.
// No guarda nada en caché: el CRM necesita internet para tener los datos al día.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (evento) => evento.waitUntil(self.clients.claim()));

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
