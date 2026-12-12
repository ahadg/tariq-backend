import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtGuard } from './jwt.guard';

const SECRET = 'unit-test-secret-0123456789-abcdefghij';
const jwt = new JwtService({ secret: SECRET });
const guard = new JwtGuard(jwt);

const ctx = (authorization?: string) => {
  const req: Record<string, any> = { headers: authorization === undefined ? {} : { authorization } };
  return { req, context: { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext };
};

describe('JwtGuard', () => {
  it('lets a valid token through and puts the user id on the request', async () => {
    const token = await jwt.signAsync({ sub: 'user-1' }, { expiresIn: '5m' });
    const { req, context } = ctx(`Bearer ${token}`);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.userId).toBe('user-1');
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['no token after Bearer', 'Bearer '],
    ['the wrong scheme', 'Basic dXNlcjpwYXNz'],
    ['a random string', 'Bearer not-a-token'],
  ])('rejects %s', async (_, header) => {
    await expect(guard.canActivate(ctx(header).context)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an expired token', async () => {
    const token = await jwt.signAsync({ sub: 'user-1' }, { expiresIn: '-1s' });
    await expect(guard.canActivate(ctx(`Bearer ${token}`).context)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token signed with another secret', async () => {
    const forged = await new JwtService({ secret: 'someone-elses-secret-0123456789' }).signAsync({ sub: 'user-1' });
    await expect(guard.canActivate(ctx(`Bearer ${forged}`).context)).rejects.toThrow(UnauthorizedException);
  });
});
