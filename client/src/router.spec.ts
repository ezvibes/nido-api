import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/auth')>();
  return {
    ...actual,
    getAuth: () => ({ currentUser: null }),
    onAuthStateChanged: vi.fn(),
  };
});

vi.mock('./utils/analytics', () => ({
  captureSessionAttribution: vi.fn(),
  trackPageView: vi.fn().mockResolvedValue(undefined),
}));

import router from './router';

describe('router navigation and fallback routes', () => {
  it('redirects /submit to /concerts#add-show', async () => {
    await router.push('/submit');
    expect(router.currentRoute.value.fullPath).toBe('/concerts#add-show');
  });

  it.each(['/signup', '/register', '/signin', '/auth'])(
    'redirects %s to /login',
    async (aliasPath) => {
      await router.push(aliasPath);
      expect(router.currentRoute.value.path).toBe('/login');
    },
  );

  it('redirects unmatched routes to /concerts instead of rendering a blank page', async () => {
    await router.push('/this-route-does-not-exist');
    expect(router.currentRoute.value.path).toBe('/concerts');
  });

  it('configures smooth hash scrollBehavior for #add-show', () => {
    const scrollBehavior = router.options.scrollBehavior;
    expect(scrollBehavior).toBeDefined();
    const result = scrollBehavior?.(
      { hash: '#add-show' } as any,
      {} as any,
      null,
    );
    expect(result).toEqual({
      el: '#add-show',
      behavior: 'smooth',
    });
  });
});
