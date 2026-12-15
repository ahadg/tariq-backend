import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { EntitlementService } from '../billing/entitlement.service';
import { setRealtimeServer } from '../common/realtime';
import { RelationsService } from '../social/relations.service';

/**
 * Live updates for the app while it's open. Connect with socket.io to
 * `wss://<domain>/ws` and `auth: { token: <access token> }`.
 * Server → app events: `message` { friendId, message }, `read` { friendId, at },
 * `salam` { requestId, fromId } and `friendAccepted` { friendId }.
 * Sending goes through REST (POST /v1/chats/:friendId/messages), so it works
 * the same with or without a socket.
 */
@WebSocketGateway({ path: '/ws', cors: { origin: true } })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly log = new Logger(ChatGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly rel: RelationsService,
    private readonly entitlements: EntitlementService,
  ) {}

  afterInit(server: Server) {
    setRealtimeServer(server);
  }

  async handleConnection(socket: Socket) {
    try {
      const token = String(socket.handshake.auth?.token ?? socket.handshake.query?.token ?? '');
      const { sub } = await this.jwt.verifyAsync<{ sub: string }>(token);
      if (!(await this.entitlements.isPlus(sub))) throw new Error('not plus');
      socket.data.userId = sub;
      await socket.join(`user:${sub}`);
      await this.rel.setOnline(sub, 1);
    } catch {
      socket.emit('error', { code: 'UNAUTHORIZED' });
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: Socket) {
    if (socket.data.userId) await this.rel.setOnline(socket.data.userId, -1).catch(() => {});
  }

  emit(userId: string, event: string, payload: unknown) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }
}
