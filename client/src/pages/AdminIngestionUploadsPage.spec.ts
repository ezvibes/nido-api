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
    await getPublishInput(wrapper, 'Time').setValue('20:00');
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

  it('leaves genre and showtime blank for new uploads and requires verified values before approving', async () => {
    const upload = buildUpload({ genre: '   ' });
    api.reviewAdminIngestionUpload.mockResolvedValue({
      ...upload,
      reviewStatus: 'approved',
    });
    const wrapper = await mountWithUpload(upload);

    await openApprovalForm(wrapper);

    expect(getGenreInput(wrapper).element.value).toBe('');
    expect(getPublishInput(wrapper, 'Time').element.value).toBe('');

    await getPublishInput(wrapper, 'Date').setValue('2026-08-01');
    expect(
      (wrapper.get('.admin-uploads__primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await getPublishInput(wrapper, 'Time').setValue('20:00');
    expect(
      (wrapper.get('.admin-uploads__primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await getGenreInput(wrapper).setValue('Jazz');
    expect(
      (wrapper.get('.admin-uploads__primary').element as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    await wrapper.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).toHaveBeenCalledWith(
      'firebase-token',
      'upload-1',
      expect.objectContaining({
        concertGenre: 'Jazz',
        concertStartsAt: '2026-08-02T00:00:00.000Z',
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
    await getPublishInput(wrapper, 'Time').setValue('20:00');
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
    expect(getPublishInput(wrapper, 'Time').element.value).toBe('');
    expect(getPublishInput(wrapper, 'Venue').element.value).toBe(
      "The Cat's Cradle",
    );
    expect(getPublishInput(wrapper, 'Band / lineup').element.value).toBe(
      'Archers of Loaf',
    );

    await getPublishInput(wrapper, 'Time').setValue('20:00');
    await wrapper.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).toHaveBeenCalledWith(
      'firebase-token',
      'upload-1',
      expect.objectContaining({
        status: 'approved',
        concertVenueName: "The Cat's Cradle",
        concertBandName: 'Archers of Loaf',
        concertStartsAt: '2026-10-16T00:00:00.000Z',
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
      wrapper.get<HTMLTextAreaElement>('#candidate-description').element.value,
    ).toBe('Doors 19:00 · $15 ADV / $20 DOS · 21+');
    expect(
      wrapper.get<HTMLTextAreaElement>('#candidate-notes').element.value,
    ).toBe('');

    await wrapper
      .get<HTMLTextAreaElement>('#candidate-notes')
      .setValue('Internal admin check: poster verified');
    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        genre: 'Americana',
        ticketUrl: 'https://etix.com/ticket/p/99887',
        description: 'Doors 19:00 · $15 ADV / $20 DOS · 21+',
        notes: 'Internal admin check: poster verified',
      }),
    );
  });

  it('preserves untouched prefilled OCR ticketUrl and description on duplicate merge, and requires explicit confirmation to overwrite conflicting curated ticketUrl', async () => {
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
      upload: {
        id: 'upload-1',
        originalFilename: 'pour-house-nov7.jpg',
        ticketUrl: 'https://submitted.example/tickets',
        createdAt: '2026-10-25T16:00:00.000Z',
        posterUrl: '/admin/ingestion/uploads/upload-1/image',
      },
    });
    const existingConcert = {
      id: 'concert-99',
      title: 'Doctor S Trio',
      startsAt: '2026-11-07T20:00:00.000Z',
      ticketUrl: 'https://etix.com/curated-existing',
      description: 'Curated public description',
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

    // Conflict between existing, submitted, and extracted URLs is surfaced
    expect(wrapper.text()).toContain('https://etix.com/curated-existing');
    expect(wrapper.text()).toContain('https://submitted.example/tickets');
    expect(wrapper.text()).toContain('https://dice.fm/event/doctor-s');

    // 1. Untouched prefilled URL preserves existing curated concert URL (sends undefined)
    await wrapper.get('.btn-duplicate-resolve').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('will be preserved during merge');
    await wrapper.get('.duplicate-action-card--merge').trigger('click');
    await flushPromises();

    expect(api.submitAdminDuplicateDecision).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        decision: 'merge',
        targetConcertId: 'concert-99',
        publishData: expect.objectContaining({
          ticketUrl: undefined,
          description: undefined,
        }),
      }),
    );

    // 2. Explicitly editing ticketUrl and description requires confirmation checkbox before merge
    api.submitAdminDuplicateDecision.mockClear();
    await wrapper
      .get<HTMLInputElement>('#candidate-ticket-url')
      .setValue('https://etix.com/replacement-url');
    await wrapper
      .get<HTMLTextAreaElement>('#candidate-description')
      .setValue('Updated public description for merge');
    await wrapper
      .get<HTMLTextAreaElement>('#candidate-notes')
      .setValue('Private merge audit note');
    await wrapper.get('.btn-duplicate-resolve').trigger('click');
    await flushPromises();

    const mergeBtn = wrapper.get<HTMLButtonElement>(
      '.duplicate-action-card--merge',
    );
    expect(mergeBtn.element.disabled).toBe(true);

    await wrapper
      .get<HTMLInputElement>('#confirm-ticket-url-overwrite')
      .setValue(true);
    await flushPromises();
    expect(mergeBtn.element.disabled).toBe(false);

    await mergeBtn.trigger('click');
    await flushPromises();

    expect(api.submitAdminDuplicateDecision).toHaveBeenCalledWith(
      'firebase-token',
      'cand-1',
      expect.objectContaining({
        decision: 'merge',
        targetConcertId: 'concert-99',
        publishData: expect.objectContaining({
          ticketUrl: 'https://etix.com/replacement-url',
          confirmTicketUrlOverwrite: true,
          description: 'Updated public description for merge',
          notes: 'Private merge audit note',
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
      wrapper.get<HTMLTextAreaElement>('#candidate-description').element.value,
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

  it('keeps cleared concertTicketUrl empty on legacy reopen and sends explicit null when cleared', async () => {
    const upload = buildUpload({
      reviewStatus: 'approved',
      concertId: 'concert-56',
      concertTitle: 'Cleared Ticket Show',
      concertGenre: 'Jazz',
      concertStartsAt: '2026-08-10T23:30:00.000Z',
      concertVenueName: 'The Pour House',
      concertBandName: 'Doctor S',
      concertTicketUrl: null,
      ticketUrl: 'https://old-upload-url.example/should-not-restore',
    });
    const wrapper = await mountWithUpload(upload);

    await wrapper.get('.admin-uploads__row').trigger('click');
    await flushPromises();

    const urlInput = wrapper.get<HTMLInputElement>(
      '.admin-uploads__publish-panel input[type="url"]',
    );
    expect(urlInput.element.value).toBe('');

    // Now test explicitly clearing an existing legacy ticketUrl sends null
    const uploadWithUrl = buildUpload({
      id: 'upload-2',
      reviewStatus: 'approved',
      concertId: 'concert-57',
      concertTitle: 'Clear Me Show',
      concertGenre: 'Jazz',
      concertStartsAt: '2026-08-10T23:30:00.000Z',
      concertVenueName: 'The Pour House',
      concertBandName: 'Doctor S',
      concertTicketUrl: 'https://etix.com/to-be-cleared',
    });
    api.reviewAdminIngestionUpload.mockResolvedValue({
      ...uploadWithUrl,
      concertTicketUrl: null,
    });
    const wrapper2 = await mountWithUpload(uploadWithUrl);
    await wrapper2.get('.admin-uploads__row').trigger('click');
    await flushPromises();

    const urlInput2 = wrapper2.get<HTMLInputElement>(
      '.admin-uploads__publish-panel input[type="url"]',
    );
    expect(urlInput2.element.value).toBe('https://etix.com/to-be-cleared');
    await urlInput2.setValue('');
    await wrapper2.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).toHaveBeenCalledWith(
      'firebase-token',
      'upload-2',
      expect.objectContaining({
        status: 'approved',
        concertTicketUrl: null,
      }),
    );
  });

  it('rejects nonexistent DST spring-forward Eastern timestamps in both candidate and legacy review without browser-local fallback', async () => {
    // 1. Candidate path
    const cand = buildCandidate({
      provenance: {
        title: { rawValue: 'Spring Forward Show', confidence: 0.9 },
        date: { rawValue: '2026-03-08', confidence: 0.9 },
        time: { rawValue: '02:30', confidence: 0.9 },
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

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();
    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.publishAdminCandidate).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain(
      'Invalid or nonexistent Eastern Time date/time',
    );

    // 2. Legacy approval path
    const upload = buildUpload({
      id: 'upload-dst',
      genre: 'Jazz',
    });
    const wrapper2 = await mountWithUpload(upload);
    await openApprovalForm(wrapper2);
    await getPublishInput(wrapper2, 'Date').setValue('2026-03-08');
    await getPublishInput(wrapper2, 'Time').setValue('02:30');
    await wrapper2.get('.admin-uploads__primary').trigger('click');
    await flushPromises();

    expect(api.reviewAdminIngestionUpload).not.toHaveBeenCalled();
    expect(wrapper2.text()).toContain(
      'Invalid or nonexistent Eastern Time date/time',
    );
  });

  it('hydrates approved publishedConcert values and private reviewAudit notes when reopening a published candidate without losing raw OCR provenance', async () => {
    const publishedConcertId = 'f3974f5a-0069-46a4-81e1-fd90dd6e95f9';
    const publishedCand = buildCandidate({
      id: 'cand-bacon-published',
      status: 'published',
      publishedConcertId,
      provenance: {
        title: { rawValue: 'DR BACON RAW OCR', confidence: 0.88 },
        date: { rawValue: '2026-04-24', confidence: 0.95 },
        time: { rawValue: '21:00:00', confidence: 0.6 },
        venueExtracted: { rawValue: 'Pour House Raw OCR', confidence: 0.82 },
        primaryGenre: { rawValue: 'Rock', confidence: 0.65 },
        ticketUrlOrInfo: 'https://raw-ocr.example/old-link',
        rawOcrText: 'DR BACON LIVE AT POUR HOUSE 9PM',
        performerLineup: {
          rawValue: 'DR BACON RAW',
          normalizedValue: [{ name: 'DR BACON RAW', isHeadliner: true }],
        },
        reviewAudit: {
          decision: 'publish',
          reviewNotes: 'Private admin verification: confirmed 11pm ET set time',
        },
      },
      upload: {
        id: 'upload-bacon-1',
        originalFilename: 'bacon1.jpg',
        reviewStatus: 'approved',
        concertId: publishedConcertId,
        createdAt: '2026-04-20T16:00:00.000Z',
        posterUrl: '/ingestion/uploads/upload-bacon-1/image',
      },
    });

    api.fetchVenues.mockResolvedValue([
      {
        id: 'venue-pour-house',
        name: 'The Pour House Music Hall',
        city: 'Raleigh',
        region: 'NC',
      },
    ]);
    api.fetchConcertGenres.mockResolvedValue({
      genres: ['Electronic', 'Funk', 'Jazz', 'Rock'],
    });
    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 1,
      items: [publishedCand],
    });
    api.fetchAdminIngestionCandidate.mockResolvedValue({
      candidate: publishedCand,
      probableDuplicates: [
        // Even if a stale payload ever included its own concert, UI must exclude it
        {
          id: publishedConcertId,
          title: 'Dr. Bacon',
          startsAt: '2026-04-25T03:00:00.000Z',
        },
      ],
      publishedConcert: {
        id: publishedConcertId,
        slug: 'dr-bacon-2026-04-24',
        title: 'Dr. Bacon',
        genre: 'Funk',
        startsAt: '2026-04-25T03:00:00.000Z', // 11:00 PM EDT on 2026-04-24
        venueId: 'venue-pour-house',
        venueName: 'The Pour House Music Hall',
        ticketUrl: 'https://etix.com/dr-bacon-raleigh',
        description: 'Late night funk celebration in downtown Raleigh.',
        lineupNames: ['Dr. Bacon', 'The Groove Collective'],
        lineup: [
          {
            bandId: 'band-1',
            bandName: 'Dr. Bacon',
            performanceOrder: 0,
            performanceRole: 'headliner',
          },
          {
            bandId: 'band-2',
            bandName: 'The Groove Collective',
            performanceOrder: 1,
            performanceRole: 'support',
          },
        ],
        isAdminApproved: true,
      },
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    // Approved canonical values hydrated (not raw OCR snapshot)
    const titleInput =
      wrapper.findAll<HTMLInputElement>('input[type="text"]')[0];
    expect(titleInput?.element.value).toBe('Dr. Bacon');
    expect(
      wrapper.get<HTMLInputElement>('input[type="date"]').element.value,
    ).toBe('2026-04-24');
    expect(
      wrapper.get<HTMLInputElement>('input[type="time"]').element.value,
    ).toBe('23:00');
    const genreSelect = wrapper
      .findAll('select')
      .find((s) =>
        s.findAll('option').some((opt) => opt.text() === '— Select Genre —'),
      );
    expect(genreSelect?.element.value).toBe('Funk');
    expect(
      wrapper.get<HTMLInputElement>('#candidate-ticket-url').element.value,
    ).toBe('https://etix.com/dr-bacon-raleigh');
    expect(
      wrapper.get<HTMLTextAreaElement>('#candidate-description').element.value,
    ).toBe('Late night funk celebration in downtown Raleigh.');
    expect(
      wrapper.get<HTMLTextAreaElement>('#candidate-notes').element.value,
    ).toBe('Private admin verification: confirmed 11pm ET set time');

    // Lineup tags reflect approved headliner + support
    const lineupTags = wrapper.findAll('.lineup-tag');
    expect(lineupTags[0]?.text()).toContain('Dr. Bacon (Headliner)');
    expect(lineupTags[1]?.text()).toContain('The Groove Collective (Support)');

    // Raw OCR provenance remains inspectable separately
    const provenanceBox = wrapper.get('.tech-provenance-box').text();
    expect(provenanceBox).toContain('DR BACON RAW OCR');
    expect(provenanceBox).toContain('DR BACON LIVE AT POUR HOUSE 9PM');

    // Published banner shown with Eastern summary and direct view/edit links
    const banner = wrapper.get('.published-status-banner');
    expect(banner.text()).toContain('Published to Concert Catalog');
    expect(banner.text()).toContain('Dr. Bacon');
    expect(banner.text()).toContain('11:00 PM ET');
    expect(banner.text()).toContain('The Pour House Music Hall');
    expect(
      wrapper.find('a[href="/concerts/dr-bacon-2026-04-24"]').exists(),
    ).toBe(true);
    expect(wrapper.find('a[href="/admin/concerts"]').exists()).toBe(true);

    // No duplicate conflict warning and no first-time Publish / Resolve Duplicate / Reject buttons (no 409 trap)
    expect(wrapper.find('.btn-publish-primary').exists()).toBe(false);
    expect(wrapper.find('.btn-duplicate-resolve').exists()).toBe(false);
    expect(wrapper.find('.btn-reject-show').exists()).toBe(false);
  });

  it('refreshes All Poster Uploads immediately after publishing a candidate so status syncs to approved', async () => {
    const cand = buildCandidate();
    api.fetchAdminIngestionUploads
      .mockResolvedValueOnce({
        total: 1,
        items: [buildUpload({ id: 'upload-1', reviewStatus: 'submitted' })],
      })
      .mockResolvedValueOnce({
        total: 1,
        items: [
          buildUpload({
            id: 'upload-1',
            reviewStatus: 'approved',
            concertId: 'concert-100',
          }),
        ],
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
      publishedConcertId: 'concert-100',
    });

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();
    expect(api.fetchAdminIngestionUploads).toHaveBeenCalledTimes(1);

    await wrapper.get('.btn-publish-primary').trigger('click');
    await flushPromises();

    expect(api.fetchAdminIngestionUploads).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('approved');
  });

  it('clearly indicates an already-approved upload in All Poster Uploads modal and labels action as Update linked concert', async () => {
    const approvedUpload = buildUpload({
      id: 'upload-linked-1',
      reviewStatus: 'approved',
      concertId: 'concert-linked-42',
      concertTitle: 'Linked Pour House Show',
      concertGenre: 'Jazz',
      concertStartsAt: '2026-08-10T23:30:00.000Z',
      concertVenueName: 'The Pour House',
      concertBandName: 'Doctor S',
    });
    const wrapper = await mountWithUpload(approvedUpload);

    await wrapper.get('.admin-uploads__row').trigger('click');
    await flushPromises();

    const linkedBanner = wrapper.get('.admin-uploads__linked-banner');
    expect(linkedBanner.text()).toContain('Already approved & published');
    expect(linkedBanner.text()).toContain('concert-linked-42');
    expect(wrapper.get('.admin-uploads__primary').text()).toBe(
      'Update linked concert',
    );

    const pendingUpload = buildUpload({
      id: 'upload-pending-1',
      reviewStatus: 'submitted',
      genre: 'Jazz',
    });
    const pendingWrapper = await mountWithUpload(pendingUpload);
    await openApprovalForm(pendingWrapper);

    expect(pendingWrapper.find('.admin-uploads__linked-banner').exists()).toBe(
      false,
    );
    expect(pendingWrapper.get('.admin-uploads__primary').text()).toBe(
      'Approve and publish',
    );
  });

  it('loads Show Review Queue thumbnails, main preview, and fullscreen modal via authenticated admin Blob URLs with caching and cleanup', async () => {
    const createObjectUrlMock = vi
      .fn()
      .mockReturnValueOnce('blob:pending-poster-1')
      .mockReturnValueOnce('blob:pending-poster-2');
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectUrlMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectUrlMock,
    });

    const cand1 = buildCandidate({
      id: 'cand-pending-1',
      upload: {
        id: 'upload-pending-1',
        originalFilename: 'big-something-w-65-north-pickers.jpeg',
        city: 'Raleigh',
        state: 'NC',
        createdAt: '2026-12-29T21:50:00.000Z',
        posterUrl: '/ingestion/uploads/upload-pending-1/image',
      },
    });
    const cand2 = buildCandidate({
      id: 'cand-pending-2',
      provenance: {
        title: { rawValue: 'Late Night Funk', confidence: 0.95 },
        date: { rawValue: '2026-12-31', confidence: 0.95 },
        time: { rawValue: '21:00', confidence: 0.9 },
        venueExtracted: { rawValue: 'Lincoln Theatre', confidence: 0.9 },
        genres: { rawValue: 'Jazz', confidence: 0.9 },
      },
      upload: {
        id: 'upload-pending-2',
        originalFilename: 'late-night-funk.jpeg',
        city: 'Raleigh',
        state: 'NC',
        createdAt: '2026-12-29T21:55:00.000Z',
        posterUrl: '/ingestion/uploads/upload-pending-2/image',
      },
    });

    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 2,
      items: [cand1, cand2],
    });
    api.fetchAdminIngestionCandidate.mockImplementation(
      async (_token: string, id: string) => ({
        candidate: id === 'cand-pending-2' ? cand2 : cand1,
        probableDuplicates: [],
      }),
    );

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    // Authenticated admin blob fetcher was called once per unique uploadId
    expect(api.fetchAdminIngestionUploadImageBlob).toHaveBeenCalledTimes(2);
    expect(api.fetchAdminIngestionUploadImageBlob).toHaveBeenCalledWith(
      'firebase-token',
      'upload-pending-1',
    );
    expect(api.fetchAdminIngestionUploadImageBlob).toHaveBeenCalledWith(
      'firebase-token',
      'upload-pending-2',
    );

    // Queue thumbnails bind authenticated Blob URLs, never raw /ingestion/uploads/:id/image
    const thumbImgs = wrapper.findAll<HTMLImageElement>(
      '.queue-item-card__thumb img',
    );
    expect(thumbImgs).toHaveLength(2);
    expect(thumbImgs[0]?.attributes('src')).toBe('blob:pending-poster-1');
    expect(thumbImgs[1]?.attributes('src')).toBe('blob:pending-poster-2');
    for (const img of wrapper.findAll('img')) {
      expect(img.attributes('src')).not.toContain('/ingestion/uploads/');
    }

    // Main poster preview binds authenticated Blob URL
    expect(wrapper.get('.poster-visual-img').attributes('src')).toBe(
      'blob:pending-poster-1',
    );

    // View Full Size opens lightbox with authenticated Blob URL
    await wrapper.get('.poster-zoom-btn').trigger('click');
    await flushPromises();
    expect(wrapper.get('.fullscreen-poster-img').attributes('src')).toBe(
      'blob:pending-poster-1',
    );
    await wrapper.get('.fullscreen-poster-close').trigger('click');

    // Switching candidates uses cached Blob URLs without re-fetching
    const cards = wrapper.findAll('.queue-item-card');
    await cards[1]!.trigger('click');
    await flushPromises();
    expect(wrapper.get('.poster-visual-img').attributes('src')).toBe(
      'blob:pending-poster-2',
    );
    await cards[0]!.trigger('click');
    await flushPromises();
    expect(wrapper.get('.poster-visual-img').attributes('src')).toBe(
      'blob:pending-poster-1',
    );
    expect(api.fetchAdminIngestionUploadImageBlob).toHaveBeenCalledTimes(2);

    // Refreshing queue with only cand2 revokes stale blob:pending-poster-1 while retaining blob:pending-poster-2
    api.fetchAdminIngestionCandidates.mockResolvedValueOnce({
      total: 1,
      items: [cand2],
    });
    await wrapper.get('.review-queue__controls .admin-uploads__refresh').trigger('click');
    await flushPromises();
    expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:pending-poster-1');
    expect(revokeObjectUrlMock).not.toHaveBeenCalledWith(
      'blob:pending-poster-2',
    );

    // Unmounting revokes remaining Blob URL cleanly
    wrapper.unmount();
    expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:pending-poster-2');
  });

  it('prefills Show / Concert Title as comma-separated lineup when pending candidate title is truncated to headliner, without affecting published candidate hydration', async () => {
    const pendingTruncated = buildCandidate({
      id: 'cand-big-something',
      status: 'pending',
      provenance: {
        title: { rawValue: 'Big Something', confidence: 0.95 },
        date: { rawValue: '2026-12-30', confidence: 0.95 },
        time: { rawValue: '20:00:00', confidence: 0.9 },
        venueExtracted: { rawValue: 'Lincoln Theatre', confidence: 0.92 },
        primaryGenre: { rawValue: 'Jazz', confidence: 0.9 },
        performerLineup: {
          rawValue: 'Big Something, 65 North Pickers, The Vibe Trio',
          normalizedValue: [
            { name: 'Big Something', isHeadliner: true },
            { name: '65 North Pickers', isHeadliner: false },
            { name: 'The Vibe Trio', isHeadliner: false },
          ],
        },
      },
    });
    const pendingSupportingActsOnly = buildCandidate({
      id: 'cand-supporting-acts',
      status: 'pending',
      provenance: {
        headliner: 'Big Something',
        supportingActs: ['65 North Pickers'],
        date: { rawValue: '2026-12-30', confidence: 0.95 },
        time: { rawValue: '20:00:00', confidence: 0.9 },
        venueExtracted: { rawValue: 'Lincoln Theatre', confidence: 0.92 },
        primaryGenre: { rawValue: 'Jazz', confidence: 0.9 },
      },
    });
    const publishedCand = buildCandidate({
      id: 'cand-published-keep-title',
      status: 'published',
      publishedConcertId: 'concert-pub-297',
      provenance: {
        title: { rawValue: 'Big Something', confidence: 0.95 },
        date: { rawValue: '2026-12-30', confidence: 0.95 },
        time: { rawValue: '20:00:00', confidence: 0.9 },
        venueExtracted: { rawValue: 'Lincoln Theatre', confidence: 0.92 },
        primaryGenre: { rawValue: 'Jazz', confidence: 0.9 },
        performerLineup: {
          rawValue: 'Big Something, 65 North Pickers',
          normalizedValue: [
            { name: 'Big Something', isHeadliner: true },
            { name: '65 North Pickers', isHeadliner: false },
          ],
        },
      },
    });

    api.fetchAdminIngestionCandidates.mockResolvedValue({
      total: 3,
      items: [pendingTruncated, pendingSupportingActsOnly, publishedCand],
    });
    api.fetchAdminIngestionCandidate.mockImplementation(
      async (_token: string, id: string) => {
        if (id === 'cand-published-keep-title') {
          return {
            candidate: publishedCand,
            probableDuplicates: [],
            publishedConcert: {
              id: 'concert-pub-297',
              slug: '2026-12-30-big-something',
              title: 'Big Something',
              genre: 'Jazz',
              startsAt: '2026-12-31T01:00:00.000Z',
              venueId: 'venue-1',
              venueName: 'Lincoln Theatre',
              lineupNames: ['Big Something', '65 North Pickers'],
              isAdminApproved: true,
            },
          };
        }
        return {
          candidate:
            id === 'cand-supporting-acts'
              ? pendingSupportingActsOnly
              : pendingTruncated,
          probableDuplicates: [],
        };
      },
    );

    const wrapper = mount(AdminIngestionUploadsPage);
    await flushPromises();

    // 1. Truncated headliner-only title expands cleanly to comma-separated lineup (no w/ or with)
    const getTitleInputValue = () =>
      wrapper.findAll<HTMLInputElement>('.show-editor-input')[0]!.element.value;
    expect(getTitleInputValue()).toBe(
      'Big Something, 65 North Pickers, The Vibe Trio',
    );
    expect(getTitleInputValue()).not.toMatch(/\b(w\/|with)\b/i);

    // 2. Explicit headliner + supportingActs without raw title prefills clean comma-separated lineup
    const cards = wrapper.findAll('.queue-item-card');
    await cards[1]!.trigger('click');
    await flushPromises();
    expect(getTitleInputValue()).toBe('Big Something, 65 North Pickers');

    // 3. Published candidate keeps canonical publishedConcert.title untouched
    await cards[2]!.trigger('click');
    await flushPromises();
    expect(getTitleInputValue()).toBe('Big Something');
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
