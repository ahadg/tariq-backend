import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// Finding people and friend requests, on the real API with Postgres and Redis.
// Users sign in with the dev login (ALLOW_DEV_LOGIN is on in test/setup-env.ts).
describe('People (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = Date.now().toString(36);
  const ids: string[] = [];
  const api = () => request(app.getHttpServer());

  /** Signs in a Plus test user named `name` and returns their token. */
  const user = async (name: string, plus = true) => {
    const res = await api().post('/v1/auth/dev').send({ subject: `${run}-${name}`, plus }).expect(201);
    ids.push(res.body.userId);
    await api().put('/v1/me/profile').set('Authorization', `Bearer ${res.body.accessToken}`).send({ displayName: `${name} ${run}` }).expect(200);
    return { token: res.body.accessToken as string, id: res.body.userId as string };
  };
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

  let zayd: { token: string; id: string };
  let maryam: { token: string; id: string };
  let omar: { token: string; id: string };
  let free: { token: string; id: string };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    zayd = await user('Zayd');
    maryam = await user('Maryam');
    omar = await user('Omar');
    free = await user('Freeman', false);
    // Lahore, about 2 km apart; Omar in Karachi.
    await api().put('/v1/me/location').set(as(zayd.token)).send({ city: 'Lahore', country: 'pk', lat: 31.5204, lng: 74.3587 }).expect(200);
    await api().put('/v1/me/location').set(as(maryam.token)).send({ city: 'lahore', country: 'PK', lat: 31.5381, lng: 74.3487 }).expect(200);
    await api().put('/v1/me/location').set(as(omar.token)).send({ city: 'Karachi', country: 'PK', lat: 24.8607, lng: 67.0011 }).expect(200);
    await api().put('/v1/me/public').set(as(maryam.token)).send({ interests: ['Quran', 'Tahajjud'], shares: { prayer: true } }).expect(200);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('finds people by part of their name, any case, but not free users or yourself', async () => {
    const res = await api().get('/v1/people/search').query({ q: `maryam ${run}`.toUpperCase() }).set(as(zayd.token)).expect(200);
    expect(res.body.people.map((p: { id: string }) => p.id)).toEqual([maryam.id]);
    const all = await api().get('/v1/people/search').query({ q: run }).set(as(zayd.token)).expect(200);
    const found = all.body.people.map((p: { id: string }) => p.id);
    expect(found).toEqual(expect.arrayContaining([maryam.id, omar.id]));
    expect(found).not.toContain(zayd.id);
    expect(found).not.toContain(free.id);
  });

  it('suggests people from the same city, then the same country', async () => {
    const city = await api().get('/v1/people/suggested').query({ scope: 'city', limit: 30 }).set(as(zayd.token)).expect(200);
    const inCity = city.body.people.map((p: { id: string }) => p.id);
    expect(inCity).toContain(maryam.id);
    expect(inCity).not.toContain(omar.id);
    const country = await api().get('/v1/people/suggested').query({ scope: 'country', limit: 30 }).set(as(zayd.token)).expect(200);
    expect(country.body.people.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([maryam.id, omar.id]));
  });

  it('filters suggestions by interest', async () => {
    const res = await api().get('/v1/people/suggested').query({ scope: 'city', interest: 'Hifz' }).set(as(zayd.token)).expect(200);
    expect(res.body.people.map((p: { id: string }) => p.id)).not.toContain(maryam.id);
    const quran = await api().get('/v1/people/suggested').query({ scope: 'city', interest: 'Quran' }).set(as(zayd.token)).expect(200);
    expect(quran.body.people.map((p: { id: string }) => p.id)).toContain(maryam.id);
  });

  it('shows members nearby with a rough distance', async () => {
    const res = await api().get('/v1/people/nearby').query({ radiusKm: 10 }).set(as(zayd.token)).expect(200);
    const m = res.body.people.find((p: { id: string }) => p.id === maryam.id);
    expect(m.distanceKm).toBe(2);
    expect(res.body.people.map((p: { id: string }) => p.id)).not.toContain(omar.id);
  });

  it('hides people who turn discoverable off', async () => {
    await api().put('/v1/me/location').set(as(omar.token)).send({ discoverable: false }).expect(200);
    const res = await api().get('/v1/people/search').query({ q: `omar ${run}` }).set(as(zayd.token)).expect(200);
    expect(res.body.people).toEqual([]);
    await api().put('/v1/me/location').set(as(omar.token)).send({ discoverable: true }).expect(200);
  });

  it('sends salam, accepts it, and then they are friends who can chat', async () => {
    const sent = await api().post(`/v1/people/${maryam.id}/request`).set(as(zayd.token)).expect(200);
    expect(sent.body.status).toBe('sent');
    const list = await api().get('/v1/friend-requests').set(as(maryam.token)).expect(200);
    expect(list.body.received[0].person.id).toBe(zayd.id);
    const accepted = await api().post(`/v1/friend-requests/${list.body.received[0].id}/accept`).set(as(maryam.token)).expect(200);
    expect(accepted.body.isFriend).toBe(true);
    await api().post(`/v1/chats/${zayd.id}/messages`).set(as(maryam.token)).send({ text: 'Salam!' }).expect(201);
    const suggested = await api().get('/v1/people/suggested').query({ scope: 'city' }).set(as(zayd.token)).expect(200);
    expect(suggested.body.people.map((p: { id: string }) => p.id)).not.toContain(maryam.id);
  });

  it('becomes friends at once when both send salam', async () => {
    await api().post(`/v1/people/${omar.id}/request`).set(as(zayd.token)).expect(200);
    const back = await api().post(`/v1/people/${zayd.id}/request`).set(as(omar.token)).expect(200);
    expect(back.body.status).toBe('friends');
  });

  it('needs Tariq Plus', async () => {
    await api().get('/v1/people/search').query({ q: 'zayd' }).set(as(free.token)).expect(403);
  });
});
