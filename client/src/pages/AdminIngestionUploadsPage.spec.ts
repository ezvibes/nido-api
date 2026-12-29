import {
  enableAutoUnmount,
  flushPromises,
  mount,
  type VueWrapper,
} from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminIngestionUploadsPage from './AdminIngestionUploadsPage.vue';

const api = vi.hoisted(() => ({
  fetchAdminIngestionUploadImageBlob: vi.fn(),
  fetchAdminIngestionUploads: vi.fn(),
  fetchConcertGenres: vi.fn(),
  reviewAdminIngestionUpload: vi.fn(),
  fetchAdminIngestionCandidates: vi.fn(),
  fetchAdminIngestionCandidate: vi.fn(),
  publishAdminCandidate: vi.fn(),
  submitAdminDuplicateDecision: vi.fn(),
  rejectAdminCandidate: vi.fn(),
  fetchVenues: vi.fn(),
}));

const auth = vi.hoisted(() => ({
  user: undefined as
    | {
        value: null | { getIdToken: () => Promise<string> };
      }
    | undefined,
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

describe('AdminIngestionUploadsPage', () => {
  beforeEach(() => {
    api.fetchAdminIngestionUploadImageBlob.mockReset();
    api.fetchAdminIngestionUploads.mockReset();
    api.fetchConcertGenres.mockReset();
    api.reviewAdminIngestionUpload.mockReset();
    api.fetchAdminIngestionCandidates.mockReset();
    api.fetchAdminIngestionCandidate.mockReset();
    api.publishAdminCandidate.mockReset();
    api.submitAdminDuplicateDecision.mockReset();
    api.rejectAdminCandidate.mockReset();
    api.fetchVenues.mockReset();

    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 0,
      items: [],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: {},
      probableDuplicates: [],
    });
    api.fetchVenues.mockResolvedValue([]);

    auth.user!.value = {
      getIdToken: vi.fn().mockResolvedValue('firebase-token'),
    };
    api.fetchAdminIngestionUploadImageBlob.mockResolvedValue(
      new Blob(['poster'], { type: 'image/jpeg' }),
    );
    api.fetchConcertGenres.mockResolvedValue({
      genres: ['Electronic', 'Jazz'],
    });

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn().mockReturnValue('blob:poster-preview'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
  });

  it('prefills the approval genre from the uploaded poster', async () => {
    const upload = buildUpload({ genre: '  Electronic  ' });
    api.reviewAdminIngestionUpload.mockResolvedValue({
      ...upload,
      reviewStatus: 'approved',
    });
    const wrapper = await mountWithUpload(upload);

    await openApprovalForm(wrapper);

    expect(getGenreInput(wrapper).element.value).toBe('Electronic');

    await selectGenre(wrapper, 'jazz', 'Jazz');
    await getPublishInput(wrapper, 'Date').setValue('2026-08-01');
    await wrapper.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).toHaveBeenCalledWith(
      'firebase-token',
      'upload-1',
      expect.objectContaining({
        status: 'approved',
        concertGenre: 'Jazz',
      }),
    );
  });

  it('uses an empty draft and payload when the upload has no genre', async () => {
    const upload = buildUpload({ genre: '   ' });
    api.reviewAdminIngestionUpload.mockResolvedValue({
      ...upload,
      reviewStatus: 'approved',
    });
    const wrapper = await mountWithUpload(upload);

    await openApprovalForm(wrapper);

    expect(getGenreInput(wrapper).element.value).toBe('');

    await getPublishInput(wrapper, 'Date').setValue('2026-08-01');
    await wrapper.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).toHaveBeenCalledWith(
      'firebase-token',
      'upload-1',
      expect.objectContaining({
        concertGenre: '',
      }),
    );
  });

  it('allows an admin to submit a new custom genre', async () => {
    const upload = buildUpload({ genre: 'Electronic' });
    api.reviewAdminIngestionUpload.mockResolvedValue({
      ...upload,
      reviewStatus: 'approved',
    });
    const wrapper = await mountWithUpload(upload);

    await openApprovalForm(wrapper);
    await getGenreInput(wrapper).setValue('Neo Soul');
    await getPublishInput(wrapper, 'Date').setValue('2026-08-01');
    await wrapper.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).toHaveBeenCalledWith(
      'firebase-token',
      'upload-1',
      expect.objectContaining({
        concertGenre: 'Neo Soul',
      }),
    );
  });

  it('prefills date, venue, and band drafts from upload hints', async () => {
    const upload = buildUpload({
      concertDate: '2026-10-15T00:00:00.000Z',
      venueName: "The Cat's Cradle",
      bandName: 'Archers of Loaf',
      genre: 'Indie Rock',
    });
    api.reviewAdminIngestionUpload.mockResolvedValue({
      ...upload,
      reviewStatus: 'approved',
    });
    const wrapper = await mountWithUpload(upload);

    await openApprovalForm(wrapper);

    expect(getPublishInput(wrapper, 'Date').element.value).toBe('2026-10-15');
    expect(getPublishInput(wrapper, 'Venue').element.value).toBe(
      "The Cat's Cradle",
    );
    expect(getPublishInput(wrapper, 'Band / lineup').element.value).toBe(
      'Archers of Loaf',
    );

    await wrapper.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).toHaveBeenCalledWith(
      'firebase-token',
      'upload-1',
      expect.objectContaining({
        status: 'approved',
        concertVenueName: "The Cat's Cradle",
        concertBandName: 'Archers of Loaf',
        concertStartsAt: expect.stringContaining('2026-10-15'),
      }),
    );
  });

  it('renders candidates in Show Review Queue and pre-selects first pending show', async () => {
    const cand = buildCandidate();
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    expect(wrapper.text()).toContain('Doctor S with The Vibe Trio');
    expect(wrapper.text()).toContain('The Pour House');
    expect(wrapper.get('.btn-publish-primary').text()).toContain(
      'Approve & Publish Show',
    );
  });

  it('renders Venue Partner provenance badge on candidate card and review header when uploader has a claimed venue', async () => {
    const cand = buildCandidate();
    cand.upload = {
      ...cand.upload,
      id: 'upload-partner-1',
      originalFilename: 'bowstring-poster.jpg',
      createdAt: '2026-11-01T12:00:00.000Z',
      posterUrl: '/ingestion/uploads/upload-partner-1/image',
      uploaderClaimedVenueId: 'bowstring-raleigh',
      uploaderClaimedVenueName: 'Bowstring Brewyard',
      uploaderVenueClaimStatus: 'pending',
    } as any;
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    const partnerBadges = wrapper.findAll('.queue-badge--partner');
    expect(partnerBadges).toHaveLength(2);
    expect(partnerBadges[0]?.text()).toContain(
      'Venue Partner: Bowstring Brewyard',
    );
    expect(partnerBadges[1]?.text()).toContain(
      'Venue Partner: Bowstring Brewyard',
    );
  });

  it('publishes show with duration tracking in <= 3 clicks', async () => {
    const cand = buildCandidate();
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });
    api.publishAdminCandidate.mockResolvedValue({
      publishedConcertId: 'concert-100',
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        title: 'Doctor S with The Vibe Trio',
        date: '2026-11-07',
        time: '20:00',
        venueName: 'The Pour House',
        bandNames: ['Doctor S', 'The Vibe Trio'],
        genre: 'Jazz',
        reviewDurationMs: expect.any(Number),
      }),
    );
  });

  it('resolves duplicate conflict via side-by-side modal', async () => {
    const cand = buildCandidate();
    const existingConcert = {
      id: 'concert-99',
      title: 'Doctor S Trio',
      startsAt: '2026-11-07T20:00:00.000Z',
      venue: { id: 'venue-1', name: 'The Pour House', city: 'Raleigh' },
      lineup: [{ band: { name: 'Doctor S' } }],
    };
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [existingConcert],
    });
    api.submitAdminDuplicateDecision.mockResolvedValue({ status: 'published' });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    const dupBtn = wrapper.get('.btn-duplicate-resolve');
    expect(dupBtn.text()).toContain('Resolve Duplicate');
    await dupBtn.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Possible Duplicate Conflict');
    expect(wrapper.text()).toContain('Doctor S Trio');

    await wrapper.get('.duplicate-action-card--link').trigger('click');
    await flushPromises();

    expect(api.submitAdminDuplicateDecision).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        decision: 'link',
        targetConcertId: 'concert-99',
        reviewDurationMs: expect.any(Number),
      }),
    );
  });

  it('rejects a candidate with reason', async () => {
    const cand = buildCandidate();
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });
    api.rejectAdminCandidate.mockResolvedValue({ status: 'rejected' });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    await wrapper.get('.btn-reject-show').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Reject Poster / Show Listing');
    await wrapper.get('.btn-confirm-reject').trigger('click');
    await flushPromises();

    expect(api.rejectAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.stringContaining('Not a live music concert event'),
    );
  });

  it('prefills ticketUrl from string provenance.ticketUrlOrInfo and preserves extracted notes on publish', async () => {
    const cand = buildCandidate({
      provenance: {
        title: { rawValue: 'Doctor S with The Vibe Trio', confidence: 0.95 },
        date: { rawValue: '2026-11-07', confidence: 0.98 },
        time: { rawValue: '20:00:00', confidence: 0.9 },
        doorsTime: { rawValue: '19:00:00', confidence: 0.9 },
        venueExtracted: { rawValue: 'The Pour House', confidence: 0.92 },
        primaryGenre: { rawValue: 'Americana', confidence: 0.9 },
        ticketPrice: '$15 ADV / $20 DOS',
        ageRestriction: '21+',
        ticketUrlOrInfo: 'Tickets: https://etix.com/ticket/p/99887.',
        performerLineup: {
          rawValue: 'Doctor S, The Vibe Trio',
          normalizedValue: [
            { name: 'Doctor S', isHeadliner: true },
            { name: 'The Vibe Trio', isHeadliner: false },
          ],
        },
      },
    });
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });
    api.publishAdminCandidate.mockResolvedValue({
      publishedConcertId: 'concert-201',
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    expect(
      wrapper.get<HTMLInputElement>('#candidate-ticket-url').element.value,
    ).toBe('https://etix.com/ticket/p/99887');
    expect(
      wrapper.get<HTMLTextAreaElement>('#candidate-notes').element.value,
    ).toBe('Doors 19:00 · $15 ADV / $20 DOS · 21+');

    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        genre: 'Americana',
        ticketUrl: 'https://etix.com/ticket/p/99887',
        notes: 'Doors 19:00 · $15 ADV / $20 DOS · 21+',
      }),
    );
  });

  it('includes ticketUrl and notes in duplicate resolution publishData', async () => {
    const cand = buildCandidate({
      provenance: {
        title: { rawValue: 'Doctor S with The Vibe Trio', confidence: 0.95 },
        date: { rawValue: '2026-11-07', confidence: 0.98 },
        time: { rawValue: '20:00:00', confidence: 0.9 },
        venueExtracted: { rawValue: 'The Pour House', confidence: 0.92 },
        genres: { rawValue: 'Jazz', confidence: 0.9 },
        ticketPrice: '$20 at the door',
        ticketUrlOrInfo: 'https://dice.fm/event/doctor-s',
        performerLineup: {
          rawValue: 'Doctor S',
          normalizedValue: [{ name: 'Doctor S', isHeadliner: true }],
        },
      },
    });
    const existingConcert = {
      id: 'concert-99',
      title: 'Doctor S Trio',
      startsAt: '2026-11-07T20:00:00.000Z',
      venue: { id: 'venue-1', name: 'The Pour House', city: 'Raleigh' },
      lineup: [{ band: { name: 'Doctor S' } }],
    };
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [existingConcert],
    });
    api.submitAdminDuplicateDecision.mockResolvedValue({ status: 'published' });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    await wrapper.get('.btn-duplicate-resolve').trigger('click');
    await flushPromises();
    await wrapper.get('.duplicate-action-card--merge').trigger('click');
    await flushPromises();

    expect(api.submitAdminDuplicateDecision).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        decision: 'merge',
        targetConcertId: 'concert-99',
        publishData: expect.objectContaining({
          ticketUrl: 'https://dice.fm/event/doctor-s',
          notes: '$20 at the door',
        }),
      }),
    );
  });

  it('does not fabricate missing date or time and supports free/at-door events cleanly', async () => {
    const cand = buildCandidate({
      provenance: {
        title: { rawValue: 'Free Courtyard Jam', confidence: 0.9 },
        venueExtracted: { rawValue: 'Transfer Co.', confidence: 0.9 },
        ticketUrlOrInfo: 'Free · Tickets at the door',
      },
    });
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    expect(
      wrapper.get<HTMLInputElement>('input[type="date"]').element.value,
    ).toBe('');
    expect(
      wrapper.get<HTMLInputElement>('input[type="time"]').element.value,
    ).toBe('');
    expect(
      wrapper.get<HTMLInputElement>('#candidate-ticket-url').element.value,
    ).toBe('');
    expect(
      wrapper.get<HTMLTextAreaElement>('#candidate-notes').element.value,
    ).toBe('Free · Tickets at the door');
    expect(
      (wrapper.get('.btn-publish-primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('never uses doorsTime as showtime, keeps doors separate, and leaves unknown start time blank', async () => {
    const cand = buildCandidate({
      provenance: {
        title: { rawValue: 'Evening Jazz Quartet', confidence: 0.9 },
        date: { rawValue: '2026-11-07', confidence: 0.95 },
        doorsTime: { rawValue: '19:00', confidence: 0.9 },
        genres: { rawValue: 'Jazz', confidence: 0.9 },
        venueExtracted: { rawValue: 'The Pour House', confidence: 0.9 },
      },
    });
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });
    api.publishAdminCandidate.mockResolvedValue({
      publishedConcertId: 'concert-909',
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    expect(
      wrapper.get<HTMLInputElement>('input[type="time"]').element.value,
    ).toBe('');
    expect(wrapper.text()).toContain('Doors: 19:00');
    expect(
      (wrapper.get('.btn-publish-primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(wrapper.text()).toContain('Please verify concert time');

    await wrapper.get('input[type="time"]').setValue('20:00');
    await flushPromises();
    expect(
      (wrapper.get('.btn-publish-primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        date: '2026-11-07',
        time: '20:00',
        genre: 'Jazz',
      }),
    );
  });

  it('removes UI first-genre fallback and requires explicit genre selection when unverified', async () => {
    const cand = buildCandidate({
      provenance: {
        title: { rawValue: 'Genreless Jam', confidence: 0.9 },
        date: { rawValue: '2026-11-07', confidence: 0.95 },
        time: { rawValue: '20:00', confidence: 0.9 },
        venueExtracted: { rawValue: 'The Pour House', confidence: 0.9 },
      },
      upload: {
        id: 'upload-1',
        originalFilename: 'jam.jpg',
        genre: undefined,
        createdAt: '2026-10-25T16:00:00.000Z',
        posterUrl: '/admin/ingestion/uploads/upload-1/image',
      },
    });
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [cand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: cand,
      probableDuplicates: [],
    });
    api.publishAdminCandidate.mockResolvedValue({
      publishedConcertId: 'concert-910',
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    const genreSelect = wrapper
      .findAll('select')
      .find((s) =>
        s.findAll('option').some((opt) => opt.text() === '— Select Genre —'),
      );
    expect(genreSelect).toBeDefined();
    expect(genreSelect!.element.value).toBe('');

    expect(
      (wrapper.get('.btn-publish-primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(wrapper.text()).toContain('Please select concert genre');

    await genreSelect!.setValue('Jazz');
    await flushPromises();
    expect(
      (wrapper.get('.btn-publish-primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        genre: 'Jazz',
      }),
    );
  });

  it('omits ticketUrl when absent instead of sending null clear, and sends null only when intentionally cleared', async () => {
    const candWithoutUrl = buildCandidate({
      provenance: {
        title: { rawValue: 'No URL Show', confidence: 0.9 },
        date: { rawValue: '2026-11-07', confidence: 0.95 },
        time: { rawValue: '20:00', confidence: 0.9 },
        genres: { rawValue: 'Jazz', confidence: 0.9 },
        venueExtracted: { rawValue: 'The Pour House', confidence: 0.9 },
      },
    });
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [candWithoutUrl],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: candWithoutUrl,
      probableDuplicates: [],
    });
    api.publishAdminCandidate.mockResolvedValue({
      publishedConcertId: 'concert-911',
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        title: 'No URL Show',
        ticketUrl: undefined,
      }),
    );

    const candWithUrl = buildCandidate({
      id: 'cand-2',
      provenance: {
        title: { rawValue: 'Has URL Show', confidence: 0.9 },
        date: { rawValue: '2026-11-07', confidence: 0.95 },
        time: { rawValue: '20:00', confidence: 0.9 },
        genres: { rawValue: 'Jazz', confidence: 0.9 },
        venueExtracted: { rawValue: 'The Pour House', confidence: 0.9 },
        ticketUrlOrInfo: 'https://etix.com/initial-tix',
      },
    });
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [candWithUrl],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: candWithUrl,
      probableDuplicates: [],
    });

    const wrapper2 = mount(AdminIngestionUploadsPage);
    await flushPromises();

    const ticketInput = wrapper2.get<HTMLInputElement>('#candidate-ticket-url');
    expect(ticketInput.element.value).toBe('https://etix.com/initial-tix');

    await ticketInput.setValue('');
    await flushPromises();

    await wrapper2.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-2',
      expect.objectContaining({
        title: 'Has URL Show',
        ticketUrl: null,
      }),
    );
  });

  it('hydrates legacy review modal from linked concert without resetting showtime or description', async () => {
    const upload = buildUpload({
      reviewStatus: 'approved',
      concertId: 'concert-55',
      concertTitle: 'Curated Pour House Show',
      concertGenre: 'Jazz',
      concertStartsAt: '2026-08-10T23:30:00.000Z', // 19:30 EDT
      concertVenueName: 'The Pour House',
      concertBandName: 'Doctor S, The Vibe Trio',
      concertDescription: 'Doors 19:00 · $15 ADV',
      concertTicketUrl: 'https://etix.com/ticket/p/55',
    });
    const wrapper = await mountWithUpload(upload);

    await wrapper.get('.admin-uploads__row').trigger('click');
    await flushPromises();

    expect(getPublishInput(wrapper, 'Concert title').element.value).toBe(
      'Curated Pour House Show',
    );
    expect(getGenreInput(wrapper).element.value).toBe('Jazz');
    expect(getPublishInput(wrapper, 'Date').element.value).toBe('2026-08-10');
    expect(getPublishInput(wrapper, 'Time').element.value).toBe('19:30');
    expect(getPublishInput(wrapper, 'Venue').element.value).toBe(
      'The Pour House',
    );
    expect(getPublishInput(wrapper, 'Band / lineup').element.value).toBe(
      'Doctor S, The Vibe Trio',
    );
    expect(
      wrapper.get<HTMLInputElement>(
        '.admin-uploads__publish-panel input[type="url"]',
      ).element.value,
    ).toBe('https://etix.com/ticket/p/55');
    expect(
      wrapper.get<HTMLTextAreaElement>('.admin-uploads__publish-panel textarea')
        .element.value,
    ).toBe('Doors 19:00 · $15 ADV');
  });
});

function buildCandidate(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cand-1',
    status: 'pending' as const,
    candidateIndex: 0,
    ingestionJobId: 'job-1',
    publishedConcertId: null,
    provenance: {
      title: { rawValue: 'Doctor S with The Vibe Trio', confidence: 0.95 },
      date: { rawValue: '2026-11-07', confidence: 0.98 },
      time: { rawValue: '20:00:00', confidence: 0.9 },
      venueExtracted: { rawValue: 'The Pour House', confidence: 0.92 },
      genres: { rawValue: 'Jazz', confidence: 0.9 },
      performerLineup: {
        rawValue: 'Doctor S, The Vibe Trio',
        normalizedValue: [
          { name: 'Doctor S', isHeadliner: true },
          { name: 'The Vibe Trio', isHeadliner: false },
        ],
      },
    },
    suggestedVenueId: 'venue-1',
    createdAt: '2026-10-25T16:00:00.000Z',
    upload: {
      id: 'upload-1',
      originalFilename: 'pour-house-nov7.jpg',
      city: 'Raleigh',
      state: 'NC',
      uploadedByUid: 'user-1',
      uploadedByUserEmail: 'camille@example.com',
      createdAt: '2026-10-25T16:00:00.000Z',
      posterUrl: '/admin/ingestion/uploads/upload-1/image',
    },
    ...overrides,
  };
}

async function mountWithUpload(upload: ReturnType<typeof buildUpload>) {
  api.fetchAdminIngestionUploads.mockResolvedValue({
    total: 1,
    items: [upload],
  });

  const wrapper = mount(AdminIngestionUploadsPage);
  await flushPromises();
  return wrapper;
}

async function openApprovalForm(wrapper: VueWrapper) {
  await wrapper.get('.admin-uploads__row').trigger('click');
  await flushPromises();
  await wrapper.get('.admin-uploads__decision--approve').trigger('click');
}

function getPublishInput(wrapper: VueWrapper, label: string) {
  const field = wrapper
    .findAll('.admin-uploads__publish-grid label')
    .find((candidate) => {
      const fieldLabel = candidate.find('span');
      return fieldLabel.exists() && fieldLabel.text() === label;
    });

  if (!field) {
    throw new Error(`Missing ${label} approval field`);
  }

  return field.get<HTMLInputElement>('input');
}

function getGenreInput(wrapper: VueWrapper) {
  return wrapper.get<HTMLInputElement>('[role="combobox"]');
}

async function selectGenre(
  wrapper: VueWrapper,
  query: string,
  expectedOption: string,
) {
  const input = getGenreInput(wrapper);
  await input.trigger('focus');
  await input.setValue(query);
  const option = wrapper
    .findAll('[role="option"]')
    .find((candidate) => candidate.text() === expectedOption);

  if (!option) {
    throw new Error(`Missing ${expectedOption} genre option`);
  }

  await option.trigger('click');
}

function buildUpload(overrides: Record<string, unknown> = {}) {
  return {
    id: 'upload-1',
    storageUri: 'gs://test-bucket/poster.jpg',
    bucket: 'test-bucket',
    objectName: 'poster.jpg',
    mimeType: 'image/jpeg',
    originalFilename: 'electronic-night.jpg',
    size: 6,
    city: 'Raleigh',
    state: 'NC',
    source: 'flyer_upload',
    uploadedByUid: 'uid-1',
    uploadedByUserEmail: 'user@example.local',
    createdAt: '2026-07-26T16:00:00.000Z',
    reviewStatus: 'submitted' as const,
    ...overrides,
  };
}
