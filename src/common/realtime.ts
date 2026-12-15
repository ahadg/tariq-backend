// Sends a live event to a user's open app (their socket.io room), from any
// service, without depending on the chat module. The chat gateway hands its
// server over here when it starts. No socket open: nothing happens (pushes
// cover that case).
import type { Server } from 'socket.io';

let server: Server | null = null;

export const setRealtimeServer = (s: Server) => {
  server = s;
};

export function emitToUser(userId: string, event: string, payload: unknown) {
  server?.to(`user:${userId}`).emit(event, payload);
}
