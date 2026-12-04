import { io, type Socket } from 'socket.io-client';
import { API_URL, tokenStore } from './api';

/** One shared connection for the whole app, created on first use. */
let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io(API_URL || undefined, {
      // Read the token on every (re)connect, so a fresh login is picked up.
      auth: (cb) => cb({ token: tokenStore.get() }),
      // WebSocket only: no long-polling fallback, so a load balancer needs no sticky sessions.
      transports: ['websocket'],
    });
  }
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}
