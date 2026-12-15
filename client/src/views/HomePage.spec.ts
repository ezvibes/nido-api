import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage from './HomePage.vue';

const routerPush = vi.hoisted(() => vi.fn());

const authState = vi.hoisted(() => ({
  user: null as {
    email: string;
    displayName: string;
    getIdToken: () => Promise<string>;
  } | null,
  signInWithGoogle: vi.fn(),
}));

const apiMocks = vi.hoisted(() => ({
  fetchConcerts: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>();
  return {
    ...actual,
    useRouter: () => ({
      push: routerPush,
    }),
  };
});

vi.mock('../composables/useAuth', async () => {
  const { ref } = await import('vue');
  const user = ref(authState.user);
  return {
    useAuth: () => {
      user.value = authState.user;
      return {
        user,
        signInWithGoogle: authState.signInWithGoogle,
      };
    },
  };
});

vi.mock('../composables/useApi', () => apiMocks);

const stubRouterLink = {
  props: ['to'],
  template: "<a :href=\"typeof to === 'string' ? to : '#'\"><slot /></a>",
};

describe('HomePage', () => {
  beforeEach(() => {
    authState.user = null;
    authState.signInWithGoogle.mockReset();
    apiMocks.fetchConcerts.mockReset();
    routerPush.mockReset();
  });

  it('renders the black hero band, search, city chips with aria-pressed, 3 sidebar cards, and newsletter prompt', async () => {
    apiMocks.fetchConcerts.mockResolvedValue({ data: [] });

    const wrapper = mount(HomePage, {
      global: {
        stubs: {
          RouterLink: stubRouterLink,
        },
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('NC CONCERT CALENDAR');
    expect(wrapper.get('#home-hero-title').text()).toBe(
      "What's happening in NC live music",
    );
    expect(wrapper.text()).toContain(
      'Every show worth showing up for, from Raleigh to Wilmington.',
    );

    const cityChips = wrapper.findAll('.ez-city-chip');
    expect(cityChips.map((chip) => chip.text())).toEqual([
      'All NC',
      'Raleigh',
      'Durham',
      'Chapel Hill',
      'Wilmington',
    ]);
    expect(cityChips[0]?.attributes('aria-pressed')).toBe('true');

    expect(wrapper.text()).toContain('Top Picks');
    expect(wrapper.text()).toContain("Know a show we're missing?");
    expect(wrapper.text()).toContain('Take it with you');
    expect(
      wrapper.find('[data-testid="newsletter-signup-banner"]').exists(),
    ).toBe(true);
    expect(wrapper.find('[data-testid="home-upcoming-empty"]').exists()).toBe(
      true,
    );

    await wrapper.get('[data-testid="hero-google-signin"]').trigger('click');
    expect(authState.signInWithGoogle).toHaveBeenCalledTimes(1);
  });

  it('renders upcoming shows with tonal fallback tiles and filters by city chip', async () => {
    apiMocks.fetchConcerts.mockResolvedValue({
      data: [
        {
          id: 'concert-1',
          title: 'Cat’s Cradle Live',
          genre: 'Indie',
          startsAt: '2026-12-20T01:00:00.000Z',
          ticketUrl: 'https://tickets.example.com/1',
          venue: {
            id: 'v1',
            name: 'Cat’s Cradle',
            city: 'Carrboro',
            region: 'NC',
          },
          lineup: [{ band: { id: 'b1', name: 'Sylvan Esso' } }],
        },
        {
          id: 'concert-2',
          title: 'Motorco Night',
          genre: 'Folk',
          startsAt: '2026-12-21T01:00:00.000Z',
          venue: {
            id: 'v2',
            name: 'Motorco Music Hall',
            city: 'Durham',
            region: 'NC',
          },
          lineup: [{ band: { id: 'b2', name: 'Mipso' } }],
        },
      ],
    });

    const wrapper = mount(HomePage, {
      global: {
        stubs: {
          RouterLink: stubRouterLink,
        },
      },
    });
    await flushPromises();

    expect(apiMocks.fetchConcerts).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        sort: 'soonest',
        region: 'nc',
        pageSize: 6,
      }),
    );

    const grid = wrapper.get('[data-testid="home-upcoming-grid"]');
    expect(grid.text()).toContain('Sylvan Esso');
    expect(grid.text()).toContain('Get tickets');
    expect(grid.text()).toContain('Mipso');
    expect(grid.text()).toContain('Motorco Music Hall');
    expect(grid.findAll('.ez-show-row__tile').length).toBe(2);

    const raleighChip = wrapper
      .findAll('.ez-city-chip')
      .find((c) => c.text() === 'Raleigh')!;
    await raleighChip.trigger('click');
    await flushPromises();

    expect(raleighChip.attributes('aria-pressed')).toBe('true');
    expect(apiMocks.fetchConcerts).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({
        sort: 'soonest',
        city: 'raleigh',
        pageSize: 6,
      }),
    );
  });

  it('submits search query to /concerts with query params', async () => {
    apiMocks.fetchConcerts.mockResolvedValue({ data: [] });

    const wrapper = mount(HomePage, {
      global: {
        stubs: {
          RouterLink: stubRouterLink,
        },
      },
    });
    await flushPromises();

    await wrapper
      .get('[data-testid="home-search-input"]')
      .setValue('Hopscotch');
    await wrapper.get('.ez-hero__search').trigger('submit');

    expect(routerPush).toHaveBeenCalledWith({
      path: '/concerts',
      query: {
        q: 'Hopscotch',
        region: 'nc',
      },
    });
  });

  it('falls back to the empty state cleanly when fetchConcerts fails', async () => {
    apiMocks.fetchConcerts.mockRejectedValue(new Error('Network error'));

    const wrapper = mount(HomePage, {
      global: {
        stubs: {
          RouterLink: stubRouterLink,
        },
      },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="home-upcoming-empty"]').exists()).toBe(
      true,
    );
    expect(wrapper.text()).toContain('Browse full calendar');
  });
});
