import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminEmailGuard } from './admin-email.guard';

describe('AdminEmailGuard', () => {
  const makeContext = (user?: Record<string, unknown>): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  it('allows configured admin email when email_verified is true or omitted', () => {
    const configService = {
      get: jest.fn().mockReturnValue('Admin@Example.com, ops@example.com '),
    } as unknown as ConfigService;
    const guard = new AdminEmailGuard(configService);

    expect(
      guard.canActivate(
        makeContext({ email: 'admin@example.com', email_verified: true }),
      ),
    ).toBe(true);
    expect(guard.canActivate(makeContext({ email: 'ops@example.com' }))).toBe(
      true,
    );
  });

  it('rejects tokens missing an email address with 403', () => {
    const configService = {
      get: jest.fn().mockReturnValue('admin@example.com'),
    } as unknown as ConfigService;
    const guard = new AdminEmailGuard(configService);

    expect(() => guard.canActivate(makeContext({ uid: 'user-1' }))).toThrow(
      new ForbiddenException('Admin access requires an email.'),
    );
  });

  it('rejects tokens explicitly carrying email_verified === false with 403', () => {
    const configService = {
      get: jest.fn().mockReturnValue('admin@example.com'),
    } as unknown as ConfigService;
    const guard = new AdminEmailGuard(configService);

    expect(() =>
      guard.canActivate(
        makeContext({ email: 'admin@example.com', email_verified: false }),
      ),
    ).toThrow(
      new ForbiddenException('Admin access requires a verified email.'),
    );
  });

  it('rejects non-admin emails with 403', () => {
    const configService = {
      get: jest.fn().mockReturnValue('admin@example.com'),
    } as unknown as ConfigService;
    const guard = new AdminEmailGuard(configService);

    expect(() =>
      guard.canActivate(
        makeContext({ email: 'member@example.com', email_verified: true }),
      ),
    ).toThrow(new ForbiddenException('Admin access denied.'));
  });
});
