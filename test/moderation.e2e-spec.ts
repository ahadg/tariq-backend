import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// Report, block and the word filter, on the real API with Postgres and Redis.
describe('Moderation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = Date.now().toString(36);
  const ids: string[] = [];
  const api = () => request(app.getHttpServer());
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });
  type U = { token: string; id: string };

  const user = async (name: string, plus = true): Promise<U> => {
    const res = await api().post('/v1/auth/dev').send({ subject: `${run}-mod-${name}`, plus }).expect(201);
    ids.push(res.body.userId);
    await api().put('/v1/me/profile').set(as(res.body.accessToken)).send({ displayName: `${name} ${run}` }).expect(200);
    return { token: res.body.accessToken, id: res.body.userId };
  };
  const post = async (u: U, text: string) => (await api().post('/v1/posts').set(as(u.token)).send({ kind: 'reflection', text, visibility: 'ummah' }).expect(201)).body.id as string;
  const feed = async (u: U) => (await api().get('/v1/posts').query({ scope: 'ummah', limit: 50 }).set(as(u.token)).expect(200)).body.posts.map((p: { id: string }) => p.id) as string[];

  let a: U, b: U, free: U;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    a = await user('Amina');
    b = await user('Bilal');
    free = await user('Faris', false);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('refuses abusive posts, comments and names', async () => {
    const bad = await api().post('/v1/posts').set(as(a.token)).send({ kind: 'reflection', text: 'what the fuck' }).expect(400);
    expect(bad.body.code).toBe('WORDS_NOT_ALLOWED');
    const id = await post(a, `Alhamdulillah ${run}`);
    await api().post(`/v1/posts/${id}/comments`).set(as(b.token)).send({ text: 'sh1t' }).expect(400);
    await api().put('/v1/me/profile').set(as(a.token)).send({ displayName: 'chutiya' }).expect(400);
  });

  it('hides a reported post from the reporter only, and keeps a copy', async () => {
    const id = await post(b, `Bad advice ${run}`);
    expect(await feed(a)).toContain(id);
    await api().post('/v1/reports').set(as(a.token)).send({ targetType: 'post', targetId: id, reason: 'spam' }).expect(201);
    await api().post('/v1/reports').set(as(a.token)).send({ targetType: 'post', targetId: id, reason: 'spam' }).expect(201);
    expect(await feed(a)).not.toContain(id);
    expect(await feed(b)).toContain(id);
    const rows = await prisma.report.findMany({ where: { reporterId: a.id, targetId: id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reportedId: b.id, content: `Bad advice ${run}`, reason: 'spam' });
  });

  it('rejects reports of yourself, of nothing, or with a bad id', async () => {
    const id = await post(a, `Mine ${run}`);
    await api().post('/v1/reports').set(as(a.token)).send({ targetType: 'post', targetId: id }).expect(403);
    await api().post('/v1/reports').set(as(a.token)).send({ targetType: 'post', targetId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    await api().post('/v1/reports').set(as(a.token)).send({ targetType: 'post', targetId: 'x' }).expect(400);
  });

  it('reports a chat message and still has it after the block ends the chat', async () => {
    const req = await api().post(`/v1/people/${b.id}/request`).set(as(a.token)).expect(200);
    await api().post(`/v1/friend-requests/${req.body.requestId}/accept`).set(as(b.token)).expect(200);
    await api().post(`/v1/chats/${a.id}/messages`).set(as(b.token)).send({ text: 'fuck you' }).expect(400);
    const m = await api().post(`/v1/chats/${a.id}/messages`).set(as(b.token)).send({ text: 'send me money' }).expect(201);
    await api().post('/v1/reports').set(as(free.token)).send({ targetType: 'message', targetId: m.body.id }).expect(404); // not in that chat
    await api().post('/v1/reports').set(as(a.token)).send({ targetType: 'message', targetId: m.body.id, reason: 'scam' }).expect(201);
    await api().post(`/v1/users/${b.id}/block`).set(as(a.token)).expect(204);
    await api().get(`/v1/chats/${a.id}/messages`).set(as(b.token)).expect(404);
    expect(await prisma.report.findFirst({ where: { targetId: m.body.id } })).toMatchObject({ reportedId: b.id, content: 'send me money' });
  });

  it('a block hides both sides everywhere until it is taken back', async () => {
    const mine = await post(a, `After block ${run}`);
    expect(await feed(b)).not.toContain(mine);
    await api().get(`/v1/people/${a.id}`).set(as(b.token)).expect(404);
    const list = await api().get('/v1/blocks').set(as(a.token)).expect(200);
    expect(list.body.map((x: { id: string }) => x.id)).toEqual([b.id]);
    await api().delete(`/v1/users/${b.id}/block`).set(as(a.token)).expect(204);
    expect(await feed(b)).toContain(mine);
  });

  it('blocking also removes a waiting salam request', async () => {
    await api().post(`/v1/people/${a.id}/request`).set(as(b.token)).expect(200);
    await api().post(`/v1/users/${b.id}/block`).set(as(a.token)).expect(204);
    await api().delete(`/v1/users/${b.id}/block`).set(as(a.token)).expect(204);
    const r = await api().get('/v1/friend-requests').set(as(a.token)).expect(200);
    expect(r.body.received).toEqual([]);
  });

  it('works without Plus, but the feed does not', async () => {
    await api().get('/v1/posts').set(as(free.token)).expect(403);
    await api().post('/v1/reports').set(as(free.token)).send({ targetType: 'user', targetId: b.id }).expect(201);
    await api().post(`/v1/users/${b.id}/block`).set(as(free.token)).expect(204);
    await api().get('/v1/blocks').set(as(free.token)).expect(200);
  });
});
