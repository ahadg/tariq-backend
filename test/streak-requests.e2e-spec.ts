import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// Streak requests: ask a friend to keep streaks on some deeds; they accept or decline.
describe('Streak requests (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = Date.now().toString(36);
  const ids: string[] = [];
  const api = () => request(app.getHttpServer());
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });
  const user = async (name: string, plus = true) => {
    const res = await api().post('/v1/auth/dev').send({ subject: `${run}-${name}`, plus }).expect(201);
    ids.push(res.body.userId);
    return { token: res.body.accessToken as string, id: res.body.userId as string };
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('sends a request, the friend sees the deeds and accepts, and the streaks start', async () => {
    const a = await user('a');
    const b = await user('b');
    const sent = await api().post('/v1/buddies/requests').set(as(a.token)).send({ friendId: b.id, deeds: ['prayer', 'quran'] }).expect(200);
    expect(sent.body.status).toBe('sent');
    const list = await api().get('/v1/buddies/requests').set(as(b.token)).expect(200);
    expect(list.body.received[0]).toMatchObject({ deeds: ['prayer', 'quran'], person: { id: a.id } });
    const buddy = await api().post(`/v1/buddies/requests/${list.body.received[0].id}/accept`).set(as(b.token)).expect(200);
    expect(buddy.body.deeds.map((d: { deed: string }) => d.deed).sort()).toEqual(['prayer', 'quran']);
    expect((await api().get('/v1/buddies/requests').set(as(a.token)).expect(200)).body.sent).toEqual([]);
  });

  it('starts at once when both ask each other', async () => {
    const a = await user('c');
    const b = await user('d');
    await api().post('/v1/buddies/requests').set(as(a.token)).send({ friendId: b.id, deeds: ['tasbih'] }).expect(200);
    const back = await api().post('/v1/buddies/requests').set(as(b.token)).send({ friendId: a.id, deeds: ['quran'] }).expect(200);
    expect(back.body.status).toBe('started');
    expect(back.body.buddy.deeds.map((d: { deed: string }) => d.deed).sort()).toEqual(['quran', 'tasbih']);
  });

  it('can be declined', async () => {
    const a = await user('e');
    const b = await user('f');
    await api().post('/v1/buddies/requests').set(as(a.token)).send({ friendId: b.id, deeds: ['prayer'] }).expect(200);
    const list = await api().get('/v1/buddies/requests').set(as(b.token)).expect(200);
    await api().delete(`/v1/buddies/requests/${list.body.received[0].id}`).set(as(b.token)).expect(204);
    expect((await api().get('/v1/buddies').set(as(a.token)).expect(200)).body.buddies).toEqual([]);
  });

  it('needs Tariq Plus on the other side', async () => {
    const a = await user('g');
    const free = await user('h', false);
    const res = await api().post('/v1/buddies/requests').set(as(a.token)).send({ friendId: free.id, deeds: ['prayer'] }).expect(403);
    expect(res.body.code).toBe('FRIEND_NOT_PLUS');
  });
});
