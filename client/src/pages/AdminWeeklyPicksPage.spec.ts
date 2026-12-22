import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminWeeklyPicksPage from './AdminWeeklyPicksPage.vue';

const api = vi.hoisted(() => ({
  generateNewsletter: vi.fn(),
  previewNewsletterSources: vi.fn(),
  pushBeehiivDraft: vi.fn(),
  getEditorialPreferences: vi.fn(),
  updateEditorialPreferences: vi.fn(),
  triggerEditionDeltaRefresh: vi.fn(),
}));

const auth = vi.hoisted(() => ({
  user: undefined as
    | { value: null | { getIdToken: () => Promise<string> } }
    | undefined,
}));

vi.mock('../composables/useAuth', async () => {
  const { ref } = await import('vue');
  auth.user = ref(null);
  return { useAuth: () => ({ user: auth.user }) };
});

vi.mock('../composables/useApi', () => api);

enableAutoUnmount(afterEach);

describe('AdminWeeklyPicksPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user!.value = {
      getIdToken: vi.fn().mockResolvedValue('firebase-token'),
    };
    api.previewNewsletterSources.mockResolvedValue({
      dateRangeLabel: 'September 2026',
      concerts: [
        {
          id: 'concert-1',
          title: 'Dr. Bacon Live',
          date: 'Friday, Sep 4, 2026',
          venue: 'The Pour House (Raleigh, NC)',
          artists: 'Dr. Bacon',
          genre: 'Funk',
          isTopPick: true,
          topPickScore: 0.9,
          isHighlightArtist: true,
          isPartnerArtist: true,
          source: 'Nido Concert Database',
        },
      ],
      calendarEvents: [],
      concertsCount: 1,
      calendarEventsCount: 0,
      totalCount: 1,
    });
    api.generateNewsletter.mockResolvedValue({
      newsletterDraft: '# Weekly Picks',
      concertsCount: 1,
    });
    api.pushBeehiivDraft.mockResolvedValue({
      id: 'post_beehiiv_test_123',
      title: 'EZ Vibes Top Picks: Tuesday, Sep 8 - Sunday, Sep 13, 2026',
      status: 'draft',
      web_url: 'https://ezvibes.beehiiv.com/p/test',
      edit_url: 'https://app.beehiiv.com/posts/post_beehiiv_test_123/edit',
    });
    api.getEditorialPreferences.mockResolvedValue({
      priorityArtists: ['Dr. Bacon', 'Big Fur'],
      partnerVenues: ['The Pour House Music Hall'],
      preferredRegions: ['Triangle (Raleigh / Durham / Chapel Hill)'],
      preferredGenres: ['Funk', 'Bluegrass'],
      weeklyNotes: {},
      activeWeeklyNotes: null,
    });
    api.updateEditorialPreferences.mockResolvedValue({
      priorityArtists: ['Dr. Bacon', 'Big Fur', 'Toubab Krewe'],
      partnerVenues: ['The Pour House Music Hall'],
      preferredRegions: ['Triangle (Raleigh / Durham / Chapel Hill)'],
      preferredGenres: ['Funk', 'Bluegrass'],
      weeklyNotes: {},
    });
    api.triggerEditionDeltaRefresh.mockResolvedValue({
      windowKey: '2026-09-01',
      dateRangeLabel: 'Tuesday, Sep 1, 2026 - Tuesday, Sep 8, 2026',
      runId: 'run-1',
      approvalRequestId: 'app-1',
      starterDraftStatus: 'staged',
      conflict: false,
      refusedConfirmed: false,
      canForceOverwrite: false,
      message: 'Updated Beehiiv [SUNDAY DRAFT] post_1.',
      edition: {
        id: 'ed-1',
        windowKey: '2026-09-01',
        status: 'draft',
        beehiivPostId: 'post_1',
        draftStagedAt: '2026-09-01T12:00:00.000Z',
        featuredConcertIds: ['concert-1'],
      },
      editorialPackSummary: {
        totalCandidates: 1,
        horizonCandidates: 0,
        coBillNotesCount: 0,
        socialConceptsCount: 0,
      },
    });
  });

  it('previews source concerts without generating a newsletter draft', async () => {
    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper.get('#startDate').setValue('2026-09-01');
    await wrapper.get('#endDate').setValue('2026-09-07');
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Preview Source Concerts'))!
      .trigger('click');
    await flushPromises();

    expect(api.previewNewsletterSources).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        startDate: '2026-09-01T00:00:00.000Z',
        endDate: '2026-09-07T23:59:59.999Z',
        useDatabase: true,
        featuredOnly: false,
        topPicksOnly: false,
      }),
    );
    expect(api.generateNewsletter).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('1');
    expect(wrapper.text()).toContain('source item ready for generation');
    expect(wrapper.text()).toContain('Dr. Bacon Live');
    expect(wrapper.text()).toContain('Approved Nido Concerts (1)');
  });

  it('generates from the same payload shape after previewing sources', async () => {
    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper.get('#startDate').setValue('2026-09-01');
    await wrapper.get('#endDate').setValue('2026-09-07');
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Preview Source Concerts'))!
      .trigger('click');
    await flushPromises();

    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(api.generateNewsletter).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        startDate: '2026-09-01T00:00:00.000Z',
        endDate: '2026-09-07T23:59:59.999Z',
        useDatabase: true,
        featuredOnly: false,
        topPicksOnly: false,
      }),
    );
    expect(wrapper.text()).toContain('Matches the latest source preview');
    expect(wrapper.find('textarea.newsletter-output-editor').exists()).toBe(
      true,
    );
  });

  it('shows a clear empty preview state without calling Gemini', async () => {
    api.previewNewsletterSources.mockResolvedValue({
      dateRangeLabel: 'September 2026',
      concerts: [],
      calendarEvents: [],
      concertsCount: 0,
      calendarEventsCount: 0,
      totalCount: 0,
    });

    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Preview Source Concerts'))!
      .trigger('click');
    await flushPromises();

    expect(api.generateNewsletter).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain(
      'No source concerts match these parameters',
    );
    expect(wrapper.text()).toContain(
      'No approved Nido concerts match this range.',
    );
  });

  it('sends featured and top pick filters when selected', async () => {
    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    const checkboxes = wrapper.findAll('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(6);
    await checkboxes[3]!.setValue(true);
    await checkboxes[4]!.setValue(true);

    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Preview Source Concerts'))!
      .trigger('click');
    await flushPromises();

    expect(api.previewNewsletterSources).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        featuredOnly: true,
        topPicksOnly: true,
      }),
    );
  });

  it('can exclude a previewed concert from the next generation request', async () => {
    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Preview Source Concerts'))!
      .trigger('click');
    await flushPromises();

    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Exclude from draft'))!
      .trigger('click');
    expect(wrapper.text()).toContain('Include in draft');

    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(api.generateNewsletter).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        excludeConcertIds: ['concert-1'],
      }),
    );
  });

  it('stages draft to Beehiiv when Push to Beehiiv button is clicked and displays editor link', async () => {
    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper.get('form').trigger('submit');
    await flushPromises();

    const pushButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Push to Beehiiv'));
    expect(pushButton).toBeDefined();

    await pushButton!.trigger('click');
    await flushPromises();

    expect(api.pushBeehiivDraft).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        htmlContent: '# Weekly Picks',
      }),
    );

    expect(wrapper.text()).toContain('Draft Staged to Beehiiv!');
    expect(wrapper.text()).toContain('post_beehiiv_test_123');

    const editorLink = wrapper.find('a.btn-beehiiv-link');
    expect(editorLink.exists()).toBe(true);
    expect(editorLink.attributes('href')).toBe(
      'https://app.beehiiv.com/posts/post_beehiiv_test_123/edit',
    );
  });

  it('displays generation errors clearly inside the preview panel when draft generation fails', async () => {
    api.generateNewsletter.mockRejectedValue(
      new Error(
        'Gemini generation failed: Context variable not found: `referral_program`.',
      ),
    );

    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(wrapper.get('.preview-panel .error-banner').text()).toContain(
      'Context variable not found',
    );
  });

  it('loads and saves persistent Firenze editorial preferences & weekly notes', async () => {
    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    expect(api.getEditorialPreferences).toHaveBeenCalled();
    await wrapper
      .get('#prefPriorityArtists')
      .setValue('Dr. Bacon, Toubab Krewe');
    await wrapper
      .get('#prefWeeklyRecap')
      .setValue('Packed room at Pour House Saturday.');
    await wrapper
      .get('[data-testid="save-editorial-preferences-btn"]')
      .trigger('click');
    await flushPromises();

    expect(api.updateEditorialPreferences).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        priorityArtists: ['Dr. Bacon', 'Toubab Krewe'],
        weeklyNotes: expect.objectContaining({
          weekendRecap: 'Packed room at Pour House Saturday.',
        }),
      }),
    );
    expect(
      wrapper.get('[data-testid="editorial-preferences-saved"]').text(),
    ).toContain('Saved Firenze editorial preferences');
  });

  it('triggers Monday Delta Refresh and surfaces external edit overwrite confirmation when conflicted', async () => {
    api.triggerEditionDeltaRefresh
      .mockResolvedValueOnce({
        windowKey: '2026-09-01',
        dateRangeLabel: 'Tuesday, Sep 1, 2026 - Tuesday, Sep 8, 2026',
        runId: 'run-1',
        approvalRequestId: 'app-1',
        starterDraftStatus: 'external_edit_conflict',
        conflict: true,
        refusedConfirmed: false,
        canForceOverwrite: true,
        message: 'Beehiiv draft was edited externally.',
        edition: {
          id: 'ed-1',
          windowKey: '2026-09-01',
          status: 'draft',
          beehiivPostId: 'post_1',
          draftStagedAt: '2026-09-01T12:00:00.000Z',
          featuredConcertIds: ['concert-1'],
        },
        editorialPackSummary: {
          totalCandidates: 1,
          horizonCandidates: 0,
          coBillNotesCount: 0,
          socialConceptsCount: 0,
        },
      })
      .mockResolvedValueOnce({
        windowKey: '2026-09-01',
        dateRangeLabel: 'Tuesday, Sep 1, 2026 - Tuesday, Sep 8, 2026',
        runId: 'run-2',
        approvalRequestId: 'app-1',
        starterDraftStatus: 'staged',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        message: 'Updated Beehiiv [SUNDAY DRAFT] post_1.',
        edition: {
          id: 'ed-1',
          windowKey: '2026-09-01',
          status: 'draft',
          beehiivPostId: 'post_1',
          draftStagedAt: '2026-09-01T12:05:00.000Z',
          featuredConcertIds: ['concert-1'],
        },
        editorialPackSummary: {
          totalCandidates: 1,
          horizonCandidates: 0,
          coBillNotesCount: 0,
          socialConceptsCount: 0,
        },
      });

    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper.get('#startDate').setValue('2026-09-01');
    await wrapper
      .get('[data-testid="weekly-picks-delta-refresh-btn"]')
      .trigger('click');
    await flushPromises();

    expect(api.triggerEditionDeltaRefresh).toHaveBeenCalledWith(
      'firebase-token',
      '2026-09-01',
      { forceOverwrite: false, skipSourceSync: true },
    );
    expect(
      wrapper.find('[data-testid="weekly-picks-force-overwrite-btn"]').exists(),
    ).toBe(true);

    await wrapper
      .get('[data-testid="weekly-picks-force-overwrite-btn"]')
      .trigger('click');
    await flushPromises();

    expect(api.triggerEditionDeltaRefresh).toHaveBeenLastCalledWith(
      'firebase-token',
      '2026-09-01',
      { forceOverwrite: true, skipSourceSync: true },
    );
  });

  it('guards cold-load auth race, disables Save until loaded, preserves commas in preferredRegions, reloads on startDate change, and passes windowKey in generateNewsletter', async () => {
    auth.user!.value = null;
    api.getEditorialPreferences
      .mockRejectedValueOnce(new Error('Network hiccup'))
      .mockResolvedValueOnce({
        priorityArtists: ['Dr. Bacon'],
        partnerVenues: ['The Pour House'],
        preferredRegions: [
          'Triangle (Raleigh, Durham, Chapel Hill)',
          'Western NC (Asheville, Boone)',
        ],
        preferredGenres: ['Funk'],
        weeklyNotes: {},
        activeWeeklyNotes: { weekendRecap: 'Initial Tuesday recap' },
      })
      .mockResolvedValueOnce({
        priorityArtists: ['Dr. Bacon'],
        partnerVenues: ['The Pour House'],
        preferredRegions: [
          'Triangle (Raleigh, Durham, Chapel Hill)',
          'Western NC (Asheville, Boone)',
        ],
        preferredGenres: ['Funk'],
        weeklyNotes: {},
        activeWeeklyNotes: { weekendRecap: 'Switched window recap' },
      });

    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    // Cold load: user is null -> Save disabled, not fetched yet
    expect(api.getEditorialPreferences).not.toHaveBeenCalled();
    expect(
      (
        wrapper.get('[data-testid="save-editorial-preferences-btn"]')
          .element as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // User signs in -> first fetch fails -> Save STILL disabled and Retry button appears
    auth.user!.value = {
      getIdToken: vi.fn().mockResolvedValue('firebase-token'),
    };
    await flushPromises();
    expect(api.getEditorialPreferences).toHaveBeenCalledTimes(1);
    expect(
      (
        wrapper.get('[data-testid="save-editorial-preferences-btn"]')
          .element as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="retry-editorial-preferences-btn"]').exists(),
    ).toBe(true);

    // Retry succeeds -> Save enabled and regions preserved intact
    await wrapper
      .get('[data-testid="retry-editorial-preferences-btn"]')
      .trigger('click');
    await flushPromises();
    expect(
      (
        wrapper.get('[data-testid="save-editorial-preferences-btn"]')
          .element as HTMLButtonElement
      ).disabled,
    ).toBe(false);

    await wrapper
      .get('[data-testid="save-editorial-preferences-btn"]')
      .trigger('click');
    await flushPromises();
    expect(api.updateEditorialPreferences).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        preferredRegions: [
          'Triangle (Raleigh, Durham, Chapel Hill)',
          'Western NC (Asheville, Boone)',
        ],
      }),
    );
    expect(
      wrapper.find('[data-testid="editorial-preferences-saved"]').exists(),
    ).toBe(true);

    // Editing clears saved message
    await wrapper.get('#prefPriorityArtists').setValue('Dr. Bacon, Big Fur');
    await flushPromises();
    expect(
      wrapper.find('[data-testid="editorial-preferences-saved"]').exists(),
    ).toBe(false);

    // Switching Tuesday startDate reloads weekly notes & passes windowKey to generateNewsletter
    await wrapper.get('#startDate').setValue('2026-09-08');
    await flushPromises();
    expect(api.getEditorialPreferences).toHaveBeenLastCalledWith(
      'firebase-token',
      '2026-09-08',
    );
    expect(
      (wrapper.get('#prefWeeklyRecap').element as HTMLTextAreaElement).value,
    ).toBe('Switched window recap');

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.generateNewsletter).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        windowKey: '2026-09-08',
      }),
    );
  });

  it('renders warning banner + 1-click Retry Starter Draft on fallback_pack_only and Beehiiv editor link on staged', async () => {
    api.triggerEditionDeltaRefresh
      .mockResolvedValueOnce({
        windowKey: '2026-09-01',
        dateRangeLabel: 'Tuesday, Sep 1, 2026 - Tuesday, Sep 8, 2026',
        runId: 'run-fb',
        approvalRequestId: 'app-1',
        starterDraftStatus: 'fallback_pack_only',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        message: 'Pack committed; starter draft timed out.',
        edition: {
          id: 'ed-1',
          windowKey: '2026-09-01',
          status: 'draft',
          beehiivPostId: null,
          draftStagedAt: null,
          featuredConcertIds: ['concert-1'],
        },
        editorialPackSummary: {
          totalCandidates: 1,
          horizonCandidates: 0,
          coBillNotesCount: 0,
          socialConceptsCount: 0,
        },
      })
      .mockResolvedValueOnce({
        windowKey: '2026-09-01',
        dateRangeLabel: 'Tuesday, Sep 1, 2026 - Tuesday, Sep 8, 2026',
        runId: 'run-staged',
        approvalRequestId: 'app-1',
        starterDraftStatus: 'staged',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        message: 'Created Beehiiv [SUNDAY DRAFT] post_99.',
        edition: {
          id: 'ed-1',
          windowKey: '2026-09-01',
          status: 'draft',
          beehiivPostId: 'post_99',
          draftStagedAt: '2026-09-01T12:00:00.000Z',
          featuredConcertIds: ['concert-1'],
        },
        editorialPackSummary: {
          totalCandidates: 1,
          horizonCandidates: 0,
          coBillNotesCount: 0,
          socialConceptsCount: 0,
        },
        beehiiv: {
          action: 'created',
          postId: 'post_99',
          editUrl: 'https://app.beehiiv.com/posts/99/edit',
        },
      });

    const wrapper = mount(AdminWeeklyPicksPage);
    await flushPromises();

    await wrapper.get('#startDate').setValue('2026-09-01');
    await wrapper
      .get('[data-testid="weekly-picks-delta-refresh-btn"]')
      .trigger('click');
    await flushPromises();

    const resultBanner = wrapper.get(
      '[data-testid="weekly-picks-delta-result"]',
    );
    expect(resultBanner.classes()).toContain('ops-banner--warning');
    expect(resultBanner.classes()).not.toContain('ops-banner--success');

    await wrapper
      .get('[data-testid="weekly-picks-retry-starter-draft-btn"]')
      .trigger('click');
    await flushPromises();

    expect(
      wrapper.get('[data-testid="weekly-picks-delta-result"]').classes(),
    ).toContain('ops-banner--success');
    expect(
      wrapper
        .get('[data-testid="weekly-picks-delta-beehiiv-link"]')
        .attributes('href'),
    ).toBe('https://app.beehiiv.com/posts/99/edit');
  });
});
