import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConcertApiItem } from '../types/concerts';
import ConcertDetailPage from './ConcertDetailPage.vue';

const api = vi.hoisted(() => ({
  fetchConcertById: vi.fn(),
  fetchConcerts: vi.fn(),
  upvoteConcert: vi.fn(),
  removeConcertUpvote: vi.fn(),
}));

const auth = vi.hoisted(() => ({
  user: undefined as
    | {
        value: null | { getIdToken: () => Promise<string> };
      }
    | undefined,
}));

const routeState = vi.hoisted(() => ({
  params: { id: 'concert-101' },
}));

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
}));

vi.mock('../composables/useAuth', async () => {
  const { ref } = await import('vue');
  auth.user = ref(null);
  return {
    useAuth: () => ({
      user: auth.user,
    }),
  };
});

vi.mock('../composables/useApi', () => api);

enableAutoUnmount(afterEach);

const routerStubs = {
  RouterLink: {
    props: ['to'],
    template: '<a :href="to"><slot /></a>',
  },
};

describe('ConcertDetailPage', () => {
  beforeEach(() => {
    routeState.params = { id: 'concert-101' };
    auth.user!.value = null;
    api.fetchConcertById.mockReset();
    api.fetchConcerts.mockReset();
    api.fetchConcerts.mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      pageSize: 4,
    });
    api.upvoteConcert.mockReset();
    api.removeConcertUpvote.mockReset();
  });

  it('loads and renders concert details, lineup, sets, venue directions, and calendar links', async () => {
    api.fetchConcertById.mockResolvedValue(buildConcert());

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    expect(api.fetchConcertById).toHaveBeenCalledWith('concert-101', undefined);
    expect(wrapper.get('.concert-detail__artist').text()).toBe(
      'Sylvan Esso · Night Drive',
    );
    expect(wrapper.get('.concert-detail__subtitle').text()).toBe(
      'Raleigh Electronic Night',
    );
    expect(wrapper.text()).toContain(
      'Doors at 7pm. Full modular synth and laser production.',
    );
    expect(wrapper.text()).toContain('Featured');
    expect(wrapper.text()).toContain('Top Pick');
    expect(wrapper.get('.concert-detail__datetime').text()).toContain(
      '7:30 PM – 11:00 PM ET',
    );

    // Lineup & Set Times
    expect(wrapper.text()).toContain('Headliner');
    expect(wrapper.text()).toContain('Support');
    expect(wrapper.text()).toContain('Synthpop');
    expect(wrapper.text()).toContain('Main Stage');

    // Venue & Google Maps Directions
    const venueSection = wrapper.get('[data-testid="venue-section"]');
    expect(venueSection.text()).toContain('Lincoln Theatre');
    expect(venueSection.text()).toContain(
      '126 E Cabarrus St, Raleigh, NC 27601',
    );
    expect(venueSection.text()).toContain('Capacity: 750');

    const mapsLink = wrapper.get('[data-testid="google-maps-link"]');
    expect(mapsLink.attributes('href')).toContain(
      'https://www.google.com/maps/search/?api=1&query=',
    );
    expect(decodeURIComponent(mapsLink.attributes('href')!)).toContain(
      'Lincoln Theatre, 126 E Cabarrus St, Raleigh, NC 27601',
    );

    // Ticket link
    const ticketLink = wrapper.get('[data-testid="ticket-link"]');
    expect(ticketLink.attributes('href')).toBe(
      'https://etix.com/ticket/p/99999?utm_source=nido&utm_medium=referral&utm_campaign=concert_discovery',
    );

    // Google Calendar link
    const gcalLink = wrapper.get('[data-testid="google-calendar-link"]');
    expect(gcalLink.attributes('href')).toContain(
      'https://calendar.google.com/calendar/render?action=TEMPLATE',
    );
    expect(gcalLink.attributes('href')).toContain(
      'dates=20260918T233000Z%2F20260919T030000Z',
    );
  });

  it('opens the high-res poster lightbox when clicked', async () => {
    api.fetchConcertById.mockResolvedValue(buildConcert());

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="poster-lightbox"]').exists()).toBe(
      false,
    );
    await wrapper.get('.concert-detail__poster').trigger('click');
    expect(wrapper.find('[data-testid="poster-lightbox"]').exists()).toBe(true);
  });

  it('generates and downloads an .ics calendar file', async () => {
    api.fetchConcertById.mockResolvedValue(buildConcert());
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock-ics-url');
    const revokeObjectUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    await wrapper.get('[data-testid="download-ics-button"]').trigger('click');

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    const blobArg = createObjectUrlSpy.mock.calls[0]?.[0] as Blob;
    expect(blobArg).toBeInstanceOf(Blob);
    expect(blobArg.type).toBe('text/calendar;charset=utf-8');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-ics-url');

    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
    clickSpy.mockRestore();
  });

  it('copies the share link to clipboard when Web Share API is unavailable', async () => {
    api.fetchConcertById.mockResolvedValue(buildConcert());
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      share: undefined,
      clipboard: { writeText: writeTextMock },
    });

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    const shareBtn = wrapper.get('[data-testid="share-button"]');
    expect(shareBtn.text()).toBe('Share');

    await shareBtn.trigger('click');
    await flushPromises();

    expect(writeTextMock).toHaveBeenCalledWith(window.location.href);
    expect(shareBtn.text()).toBe('Link copied!');
  });

  it('toggles upvote when signed in', async () => {
    auth.user!.value = {
      getIdToken: vi.fn().mockResolvedValue('firebase-token'),
    };
    api.fetchConcertById.mockResolvedValue(
      buildConcert({ upvoteCount: 5, upvotedByMe: false }),
    );
    api.upvoteConcert.mockResolvedValue({
      concertId: 'concert-101',
      upvoteCount: 6,
      upvotedByMe: true,
      trendingWeekUpvotes: 4,
    });

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    expect(api.fetchConcertById).toHaveBeenCalledWith(
      'concert-101',
      'firebase-token',
    );

    const upvoteBtn = wrapper.get('[data-testid="upvote-button"]');
    expect(upvoteBtn.text()).toContain('5');

    await upvoteBtn.trigger('click');
    await flushPromises();

    expect(api.upvoteConcert).toHaveBeenCalledWith(
      'firebase-token',
      'concert-101',
    );
    expect(upvoteBtn.text()).toContain('6');
    expect(upvoteBtn.attributes('aria-pressed')).toBe('true');
  });

  it('shows not-found error state when concert request fails', async () => {
    api.fetchConcertById.mockRejectedValue(new Error('404 Not Found'));

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="concert-detail-error"]').exists()).toBe(
      true,
    );
    expect(wrapper.text()).toContain('Concert not found');
  });

  it('updates document title, canonical link, and injects schema.org/MusicEvent JSON-LD on mount and cleans up on unmount', async () => {
    api.fetchConcertById.mockResolvedValue(buildConcert());

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    expect(document.title).toBe(
      'Sylvan Esso · Night Drive at Lincoln Theatre | EZ Vibes Concerts',
    );

    const canonical = document.head.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]',
    );
    expect(canonical?.getAttribute('href')).toContain('/concerts/concert-101');

    const jsonLdEl = document.getElementById('nido-event-jsonld');
    expect(jsonLdEl).not.toBeNull();
    expect(jsonLdEl?.getAttribute('type')).toBe('application/ld+json');
    const parsed = JSON.parse(jsonLdEl?.textContent || '{}');
    expect(parsed['@type']).toBe('MusicEvent');
    expect(parsed.name).toBe('Raleigh Electronic Night');
    expect(parsed.location?.name).toBe('Lincoln Theatre');

    wrapper.unmount();
    expect(document.getElementById('nido-event-jsonld')).toBeNull();
    expect(document.title).toBe('EZ Vibes Concerts');
  });

  it('uses concert.slug for canonical link, og:url, and schema.org url when present', async () => {
    api.fetchConcertById.mockResolvedValue(
      buildConcert({
        id: '74c3bcf1-f13e-40d6-bf25-3c27954f5f1e',
        slug: '2026-12-22-a-clockwork-christmas',
      }),
    );

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    const canonical = document.head.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]',
    );
    expect(canonical?.getAttribute('href')).toContain(
      '/concerts/2026-12-22-a-clockwork-christmas',
    );

    const ogUrl = document.head.querySelector<HTMLMetaElement>(
      'meta[property="og:url"]',
    );
    expect(ogUrl?.getAttribute('content')).toContain(
      '/concerts/2026-12-22-a-clockwork-christmas',
    );

    const parsed = JSON.parse(
      document.getElementById('nido-event-jsonld')?.textContent || '{}',
    );
    expect(parsed.url).toContain('/concerts/2026-12-22-a-clockwork-christmas');

    wrapper.unmount();
  });

  it('prioritizes clean concert.title over stale JamBase-polluted lineup band names in h1 and document title', async () => {
    api.fetchConcertById.mockResolvedValue(
      buildConcert({
        title: 'Yarn',
        lineup: [
          {
            performanceRole: 'headliner',
            performanceOrder: 0,
            band: {
              id: 'band-polluted',
              name: 'Yarn at Lincoln Theatre (Dec 19, 2026)',
              slug: 'yarn-at-lincoln-theatre-dec-19-2026',
            },
          },
        ],
      }),
    );

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    expect(wrapper.get('.concert-detail__artist').text()).toBe('Yarn');
    expect(wrapper.find('.concert-detail__subtitle').exists()).toBe(false);
    expect(document.title).toBe('Yarn at Lincoln Theatre | EZ Vibes Concerts');
  });

  it('prioritizes concert.title when editorialLockedAt is set', async () => {
    api.fetchConcertById.mockResolvedValue(
      buildConcert({
        title: 'Yarn & Friends Holiday Show',
        editorialLockedAt: '2026-10-01T12:00:00.000Z',
      }),
    );

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    expect(wrapper.get('.concert-detail__artist').text()).toBe(
      'Yarn & Friends Holiday Show',
    );
    expect(wrapper.find('.concert-detail__subtitle').exists()).toBe(false);
    expect(document.title).toBe(
      'Yarn & Friends Holiday Show at Lincoln Theatre | EZ Vibes Concerts',
    );
  });

  it('renders breadcrumb, 4 fact tiles with TBA fallbacks, editorial take only when editorialized, and more-in-city row', async () => {
    api.fetchConcertById.mockResolvedValue(buildConcert());
    api.fetchConcerts.mockResolvedValue({
      data: [
        buildConcert({
          id: 'concert-102',
          title: 'Local Opener Night',
          lineup: [],
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 4,
    });

    const wrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();

    const breadcrumb = wrapper.get('.ez-breadcrumb').text();
    expect(breadcrumb).toContain('← Calendar');
    expect(breadcrumb).toContain('Raleigh');
    expect(breadcrumb).toContain('Sylvan Esso · Night Drive');

    const factText = wrapper.get('.ez-fact-grid').text();
    expect(factText).toContain('Doors');
    expect(factText).toContain('Price');
    expect(factText).toContain('Ages');
    expect(factText).toContain('TBA');

    expect(wrapper.find('[data-testid="ez-vibes-take"]').exists()).toBe(true);
    expect(
      wrapper.get('[data-testid="more-in-city-section"]').text(),
    ).toContain('More this week in Raleigh');
    expect(
      wrapper.get('[data-testid="more-in-city-section"]').text(),
    ).toContain('Local Opener Night');

    // Community-only listing omits "The EZ Vibes take"
    api.fetchConcertById.mockResolvedValue(
      buildConcert({
        isFeatured: false,
        isTopPick: false,
        editorialLockedAt: null,
      }),
    );
    const communityWrapper = mount(ConcertDetailPage, {
      global: { stubs: routerStubs },
    });
    await flushPromises();
    expect(
      communityWrapper.find('[data-testid="ez-vibes-take"]').exists(),
    ).toBe(false);
  });
});

function buildConcert(overrides: Partial<ConcertApiItem> = {}): ConcertApiItem {
  return {
    id: 'concert-101',
    title: 'Raleigh Electronic Night',
    genre: 'Electronic',
    startsAt: '2026-09-18T23:30:00.000Z',
    endsAt: '2026-09-19T03:00:00.000Z',
    description: 'Doors at 7pm. Full modular synth and laser production.',
    ticketUrl: 'https://etix.com/ticket/p/99999',
    posterUrl: '/ingestion/uploads/upload-101/image',
    isFeatured: true,
    isTopPick: true,
    upvoteCount: 12,
    upvotedByMe: false,
    trendingWeekUpvotes: 5,
    venue: {
      id: 'venue-1',
      name: 'Lincoln Theatre',
      address: '126 E Cabarrus St',
      city: 'Raleigh',
      region: 'NC',
      postalCode: '27601',
      capacity: 750,
    },
    lineup: [
      {
        performanceRole: 'headliner',
        performanceOrder: 0,
        band: {
          id: 'band-1',
          name: 'Sylvan Esso',
          slug: 'sylvan-esso',
          genres: ['Electronic', 'Synthpop'],
        },
      },
      {
        performanceRole: 'support',
        performanceOrder: 1,
        band: {
          id: 'band-2',
          name: 'Night Drive',
          slug: 'night-drive',
          genres: ['Darkwave'],
        },
      },
    ],
    sets: [
      {
        id: 'set-1',
        stageName: 'Main Stage',
        startsAt: '2026-09-19T00:30:00.000Z',
        endsAt: '2026-09-19T02:00:00.000Z',
        band: {
          id: 'band-1',
          name: 'Sylvan Esso',
          slug: 'sylvan-esso',
        },
      },
    ],
    ...overrides,
  };
}
