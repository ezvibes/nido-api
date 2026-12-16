import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';

const authUser = vi.hoisted(() => ({
  value: { email: 'member@example.com', displayName: 'Member' } as {
    email: string;
    displayName: string;
  } | null,
}));

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>();
  return {
    ...actual,
    useRoute: () => ({ path: '/' }),
  };
});

vi.mock('./composables/useAuth', async () => {
  const { ref } = await import('vue');
  const user = ref(authUser.value);
  return {
    useAuth: () => {
      user.value = authUser.value;
      return {
        user,
        signOut: vi.fn(),
        needsOnboarding: ref(false),
      };
    },
  };
});

enableAutoUnmount(afterEach);

describe('App navigation', () => {
  it('renders in-app Calendar nav, Add a show, Login/Sign Up, and footer links when signed out', () => {
    authUser.value = null;
    const wrapper = mount(App, {
      global: {
        stubs: {
          RouterLink: {
            props: ['to'],
            template: '<a :href="to"><slot /></a>',
          },
          RouterView: true,
        },
      },
    });

    const navLinks = wrapper.findAll('.ez-nav a');
    expect(navLinks.map((link) => link.text())).toEqual(['Calendar']);
    expect(navLinks[0]?.attributes('href')).toBe('/concerts');
    expect(wrapper.get('.ez-header__actions').text()).toContain('Add a show');
    expect(
      wrapper.get('.ez-header__actions a[href="/concerts#add-show"]').text(),
    ).toBe('Add a show');
    expect(wrapper.get('.ez-header__actions').text()).toContain('Login');
    expect(wrapper.get('.ez-header__actions').text()).toContain('Sign Up');

    const footerLinks = wrapper.findAll('.ez-footer__links a');
    expect(footerLinks.map((link) => link.attributes('href'))).toEqual([
      'https://www.ezvibes.us/top-picks',
      'https://www.ezvibes.us/about',
      'https://www.ezvibes.us/partnerships',
      'https://discord.gg/QyGMywap',
    ]);
    expect(wrapper.get('.ez-footer').text()).toContain(
      'Calendar powered by Nido',
    );
  });

  it('renders My Concerts and My Submissions in primary nav when signed in and hides admin tools from non-admins', async () => {
    authUser.value = { email: 'member@example.com', displayName: 'Member' };
    const wrapper = mount(App, {
      global: {
        stubs: {
          RouterLink: {
            props: ['to'],
            template: '<a :href="to"><slot /></a>',
          },
          RouterView: true,
        },
      },
    });

    const navLinks = wrapper.findAll('.ez-nav a');
    expect(navLinks.map((link) => link.text())).toEqual([
      'Calendar',
      'My Concerts',
      'My Submissions',
    ]);
    expect(
      wrapper.find('.header-menu > a[href="/concert-sync"]').exists(),
    ).toBe(false);

    await wrapper.get('.account-menu__button').trigger('click');
    await flushPromises();

    expect(
      wrapper.find('.account-menu__dropdown a[href="/concert-sync"]').exists(),
    ).toBe(false);
    expect(
      wrapper.get('.account-menu__dropdown a[href="/my-submissions"]').text(),
    ).toBe('My Poster Submissions');
  });

  it('shows Sync Doctor and clarified admin review labels for admin users', async () => {
    authUser.value = { email: 'ezvibesinc@gmail.com', displayName: 'Admin' };
    const wrapper = mount(App, {
      global: {
        stubs: {
          RouterLink: {
            props: ['to'],
            template: '<a :href="to"><slot /></a>',
          },
          RouterView: true,
        },
      },
    });

    await wrapper.get('.account-menu__button').trigger('click');
    await flushPromises();

    expect(
      wrapper.get('.account-menu__dropdown a[href="/concert-sync"]').text(),
    ).toBe('Sync Doctor');
    expect(
      wrapper.get('.account-menu__dropdown a[href="/admin/concerts"]').text(),
    ).toBe('Admin Concerts');
    expect(
      wrapper
        .get('.account-menu__dropdown a[href="/admin/ingestion/uploads"]')
        .text(),
    ).toBe('Poster Review (OCR)');
  });
});
