// Loaded by Workbox through importScripts. No personal data is shown in OS notifications.
// The server sends only generic, name-free text and one of a few known app paths.
const PUSH_PATHS = ['/requests', '/people']
const DEFAULT_BODY = '새 알림이 도착했어요.'

self.addEventListener('push', event => {
  let payload = {}
  try { payload = event.data ? event.data.json() : {} } catch { /* display generic notification */ }
  const body = typeof payload.body === 'string' && payload.body.trim() && payload.body.length <= 120
    ? payload.body : DEFAULT_BODY
  const url = PUSH_PATHS.includes(payload.url) ? payload.url : '/requests'
  const options = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    // One notification per destination, so different kinds do not replace each other.
    tag: 'dating-' + url.slice(1),
    renotify: true,
    data: { url },
  }
  event.waitUntil(self.registration.showNotification('소개팅 주선 노트', options))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const path = PUSH_PATHS.includes(event.notification.data?.url) ? event.notification.data.url : '/'
  const target = new URL(path, self.location.origin).href
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of clients) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.navigate(target)
        return client.focus()
      }
    }
    return self.clients.openWindow(target)
  })())
})
