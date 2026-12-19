// The browser's WebSocket behind the mailbox adapters (D350). This is the one file that may name
// `WebSocket`: an ESLint rule refuses it anywhere else, so no other code opens a connection the
// `wss:` of `connect-src` would allow.

import type { OpenRelaySocket } from './relay-socket';

export const openWebSocket: OpenRelaySocket = (url, protocol, events) => {
  const socket = protocol === null ? new WebSocket(url) : new WebSocket(url, protocol);
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => {
    events.onOpen();
  };
  socket.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
    events.onMessage(typeof event.data === 'string' ? event.data : new Uint8Array(event.data));
  };
  socket.onerror = () => {
    socket.close();
  };
  socket.onclose = () => {
    events.onClose();
  };
  return {
    send: (frame) => {
      socket.send(typeof frame === 'string' ? frame : new Uint8Array(frame));
    },
    close: () => {
      socket.close();
    },
  };
};
