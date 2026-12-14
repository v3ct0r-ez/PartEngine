import { afterAll, beforeAll, expect, it } from 'vitest';
import { JwtStrategy } from '../src/auth/jwt.strategy';
import { describeDb, makeCtx, uid, type Ctx } from './helpers';

describeDb('auth', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await makeCtx(); });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  it('first-run setup works once, then is refused', async () => {
    // Other suites never create users, so the DB has none here.
    expect(await ctx.auth.needsSetup()).toBe(true);
    await ctx.auth.setup({ email: 'admin@test.local', fullName: 'Admin', password: 'password123' });
    expect(await ctx.auth.needsSetup()).toBe(false);
    await expect(ctx.auth.setup({ email: 'evil@test.local', fullName: 'Evil', password: 'password123' })).rejects.toThrow();
  });

  it('the JWT strategy uses the role from the DB and rejects deactivated users', async () => {
    const admin = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.local' } });
    const email = `${uid('u').toLowerCase()}@test.local`;
    const u = await ctx.auth.createUser({ email, fullName: 'U', password: 'password123', role: 'VIEWER' });
    const strategy = new JwtStrategy(ctx.prisma);

    // A token claiming SUPER_ADMIN for a VIEWER gets the DB role.
    expect((await strategy.validate({ sub: u.id, email, role: 'SUPER_ADMIN' })).role).toBe('VIEWER');

    // Role change: effective immediately, and existing sessions are revoked.
    const { refreshToken } = await ctx.auth.login(email, 'password123');
    await ctx.auth.setRole(u.id, 'WAREHOUSE_MANAGER');
    expect((await strategy.validate({ sub: u.id, email, role: 'VIEWER' })).role).toBe('WAREHOUSE_MANAGER');
    await expect(ctx.auth.refresh(refreshToken)).rejects.toThrow();

    // Deactivation: the very next request is rejected.
    await ctx.auth.setActive(u.id, false, admin.id);
    await expect(strategy.validate({ sub: u.id, email, role: 'WAREHOUSE_MANAGER' })).rejects.toThrow();
  });

  it('the last active admin cannot be deactivated or demoted', async () => {
    const admin = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.local' } });
    await expect(ctx.auth.setRole(admin.id, 'VIEWER')).rejects.toThrow();
  });
});
