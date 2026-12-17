import type { QueryClient } from '@tanstack/react-query';
import { createLiveClient, type LiveClient, type LiveTableLoader } from '@/lib/live/client';
import { FakeSocket, fakeVisibility } from '@/lib/live/test-support';

/**
 * A live client whose socket is a FakeSocket: the test plays the server and the screen never opens a real socket.
 * `loadTable` is the table loader of the app (the snapshot route, LIV-005) when a test gives it.
 */
export function makeLiveClient(queryClient: QueryClient, loadTable?: LiveTableLoader): { client: LiveClient; sockets: () => FakeSocket[] } {
  const client = createLiveClient({
    queryClient,
    loadTable,
    // Given, so the node test environment (no window.location) never needs the page address.
    url: 'ws://test.invalid/ws',
    createSocket: (url) => new FakeSocket(url),
    visibility: fakeVisibility(),
    online: { subscribe: () => () => undefined },
  });
  return { client, sockets: () => FakeSocket.all };
}
