import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminConcertsPage from './AdminConcertsPage.vue';

const api = vi.hoisted(() => ({
  fetchAdminConcerts: vi.fn(),
  fetchConcertGenres: vi.fn(),
  fetchVenues: vi.fn(),
  updateAdminConcert: vi.fn(),
  setConcertApproval: vi.fn(),
  setBulkConcertApproval: vi.fn(),
  createConcert: vi.fn(),
  uploadConcertPoster: vi.fn(),
  fetchAdminProposals: vi.fn(),
  approveAdminProposal: vi.fn(),
  batchApproveProposals: vi.fn(),
  rejectAdminProposal: vi.fn(),
  fetchCatalogSources: vi.fn(),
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

describe('AdminConcertsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user!.value = {
      getIdToken: vi.fn().mockResolvedValue('firebase-token'),
    };
    api.fetchConcertGenres.mockResolvedValue({ genres: ['Jazz', 'Rock'] });
    api.fetchVenues.mockResolvedValue([
      { id: 'venue-1', name: 'The Pour House', city: 'Raleigh' },
    ]);
    api.fetchAdminConcerts.mockResolvedValue({
      data: [buildConcert()],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    api.fetchAdminProposals.mockResolvedValue({
      items: [buildProposal()],
      total: 1,
      page: 1,
      pageSize: 25,
      pendingCount: 1,
      cancellationCount: 0,
      updateCount: 0,
      additionCount: 1,
    });
    api.approveAdminProposal.mockResolvedValue({ status: 'approved' });
    api.batchApproveProposals.mockResolvedValue({
      totalRequested: 1,
      approvedCount: 1,
      rejectedCount: 0,
      approvedIds: ['proposal-1'],
    });
    api.rejectAdminProposal.mockResolvedValue({ status: 'rejected' });
    api.fetchCatalogSources.mockResolvedValue([]);
  });

  it('loads the active catalog with authenticated admin filters', async () => {
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    expect(api.fetchAdminConcerts).toHaveBeenCalledWith('firebase-token', {
      q: undefined,
      catalogStatus: 'active',
      approvalStatus: undefined,
      isFeatured: undefined,
      startsAfter: undefined,
      startsBefore: undefined,
      sort: 'soonest',
      page: 1,
      pageSize: 25,
    });
    expect(wrapper.text()).toContain('Summer Jam');
    expect(wrapper.text()).toContain('1 concert');
  });

  it('filters by date window and sort order', async () => {
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const selects = wrapper.findAll('.select-filter select');
    const dateSelect = selects[0]!;
    const sortSelect = selects[1]!;

    await dateSelect.setValue('week');
    await sortSelect.setValue('latest');
    await flushPromises();

    expect(api.fetchAdminConcerts).toHaveBeenLastCalledWith(
      'firebase-token',
      expect.objectContaining({
        catalogStatus: 'active',
        sort: 'latest',
        startsAfter: expect.any(String),
        startsBefore: expect.any(String),
        page: 1,
        pageSize: 25,
      }),
    );
  });

  it('paginates through the complete admin catalog', async () => {
    api.fetchAdminConcerts
      .mockResolvedValueOnce({
        data: [buildConcert()],
        total: 30,
        page: 1,
        pageSize: 25,
      })
      .mockResolvedValueOnce({
        data: [buildConcert({ id: 'concert-26', title: 'Late Page Show' })],
        total: 30,
        page: 2,
        pageSize: 25,
      });

    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    expect(wrapper.text()).toContain('1-1 of 30 concerts');
    await wrapper.get('.catalog-pagination button:last-child').trigger('click');
    await flushPromises();

    expect(api.fetchAdminConcerts).toHaveBeenLastCalledWith('firebase-token', {
      q: undefined,
      catalogStatus: 'active',
      approvalStatus: undefined,
      isFeatured: undefined,
      startsAfter: undefined,
      startsBefore: undefined,
      sort: 'soonest',
      page: 2,
      pageSize: 25,
    });
    expect(wrapper.text()).toContain('Late Page Show');
    expect(wrapper.text()).toContain('Page 2 of 2');
  });

  it('approves a listing for public discovery', async () => {
    api.setConcertApproval.mockResolvedValue({
      id: 'concert-1',
      isAdminApproved: true,
    });

    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const approveButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text().includes('Approve listing'));
    expect(approveButton).toBeDefined();

    await approveButton!.trigger('click');
    await flushPromises();

    expect(api.setConcertApproval).toHaveBeenCalledWith(
      'firebase-token',
      'concert-1',
      true,
    );
    expect(wrapper.text()).toContain(
      'approved for public discovery when active',
    );
    expect(wrapper.text()).toContain('Revoke approval');
  });

  it('clears the approval badge after revoking publication', async () => {
    api.fetchAdminConcerts.mockResolvedValue({
      data: [buildConcert({ isAdminApproved: true, isTopPick: true })],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    api.setConcertApproval.mockResolvedValue(
      buildConcert({ isAdminApproved: false, isTopPick: false }),
    );
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    await wrapper
      .findAll('.concert-row__actions button')
      .find((button) => button.text() === 'Revoke approval')!
      .trigger('click');
    await flushPromises();

    expect(api.setConcertApproval).toHaveBeenCalledWith(
      'firebase-token',
      'concert-1',
      false,
    );
    expect(wrapper.text()).toContain('removed from public discovery');
    expect(wrapper.find('.status--approved').exists()).toBe(false);
    expect(wrapper.text()).toContain('Approve listing');
  });

  it('hides a concert using the version returned by the API', async () => {
    api.updateAdminConcert.mockResolvedValue(
      buildConcert({ catalogStatus: 'hidden', isFeatured: false, version: 8 }),
    );
    api.fetchAdminConcerts
      .mockResolvedValueOnce({
        data: [buildConcert()],
        total: 1,
        page: 1,
        pageSize: 25,
      })
      .mockResolvedValueOnce({ data: [], total: 0, page: 1, pageSize: 25 });
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const hideButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text() === 'Hide');
    await hideButton!.trigger('click');
    await flushPromises();

    expect(api.updateAdminConcert).toHaveBeenCalledWith(
      'firebase-token',
      'concert-1',
      { expectedVersion: 7, catalogStatus: 'hidden' },
    );
    expect(wrapper.find('.concert-row').exists()).toBe(false);
    expect(wrapper.text()).toContain('Summer Jam is now hidden.');
  });

  it('edits content without exposing synchronization controls', async () => {
    api.updateAdminConcert.mockResolvedValue(
      buildConcert({ title: 'Summer Jam Updated', version: 8 }),
    );
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const editButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text() === 'Edit');
    await editButton!.trigger('click');

    expect(wrapper.text()).not.toContain('Calendar updates');
    expect(wrapper.text()).not.toContain('Resume updates');

    await wrapper
      .get<HTMLInputElement>('.editor .field--wide input')
      .setValue('Summer Jam Updated');
    await selectGenre(wrapper, 'jazz', 'Jazz');
    await wrapper.get('.editor').trigger('submit');
    await flushPromises();

    expect(api.updateAdminConcert).toHaveBeenCalledWith(
      'firebase-token',
      'concert-1',
      expect.objectContaining({
        expectedVersion: 7,
        title: 'Summer Jam Updated',
        genre: 'Jazz',
        venueId: 'venue-1',
      }),
    );
    expect(wrapper.find('.editor').exists()).toBe(false);
    expect(api.fetchAdminConcerts).toHaveBeenCalledTimes(2);
  });

  it('creates a new concert via the Add Concert modal', async () => {
    api.createConcert.mockResolvedValue(
      buildConcert({ id: 'concert-new', title: 'New Funk Show' }),
    );

    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const addButton = wrapper
      .findAll('.catalog-admin__header button')
      .find((b) => b.text().includes('Add Concert'));
    await addButton!.trigger('click');

    expect(wrapper.text()).toContain('Add new concert');

    await wrapper
      .get<HTMLInputElement>(
        '.editor input[placeholder="e.g. Dr. Bacon & Friends"]',
      )
      .setValue('New Funk Show');
    await selectGenre(wrapper, 'jazz', 'Jazz');
    await wrapper.get<HTMLSelectElement>('.editor select').setValue('venue-1');

    await wrapper.get('.editor').trigger('submit');
    await flushPromises();

    expect(api.createConcert).toHaveBeenCalledWith(
      'firebase-token',
      expect.objectContaining({
        title: 'New Funk Show',
        genre: 'Jazz',
        venueId: 'venue-1',
      }),
    );
    expect(wrapper.text()).toContain('Successfully created New Funk Show!');
  });

  it('reloads totals after a successful mutation changes the filtered result set', async () => {
    api.fetchAdminConcerts
      .mockResolvedValueOnce({
        data: [buildConcert()],
        total: 26,
        page: 1,
        pageSize: 25,
      })
      .mockResolvedValueOnce({
        data: [],
        total: 0,
        page: 1,
        pageSize: 25,
      });
    api.updateAdminConcert.mockResolvedValue(
      buildConcert({ catalogStatus: 'hidden', isFeatured: false, version: 8 }),
    );
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const hideButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text() === 'Hide');
    await hideButton!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('0 concerts');
    expect(wrapper.find('.catalog-pagination').exists()).toBe(false);
  });

  it('requires in-app confirmation before archiving', async () => {
    api.updateAdminConcert.mockResolvedValue(
      buildConcert({ catalogStatus: 'archived', version: 8 }),
    );
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const archive = wrapper
      .findAll('.concert-row__actions button')
      .find((button) => button.text() === 'Archive');
    await archive!.trigger('click');

    expect(wrapper.get('[role="alertdialog"]').text()).toContain('Summer Jam');
    expect(api.updateAdminConcert).not.toHaveBeenCalled();

    await wrapper
      .get('[role="alertdialog"] .button--secondary')
      .trigger('click');
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
    expect(api.updateAdminConcert).not.toHaveBeenCalled();

    await archive!.trigger('click');
    await wrapper.get('[role="alertdialog"]').trigger('keydown', {
      key: 'Escape',
    });
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
    expect(api.updateAdminConcert).not.toHaveBeenCalled();

    await archive!.trigger('click');
    await wrapper.get('[role="alertdialog"] .button--danger').trigger('click');
    await flushPromises();

    expect(api.updateAdminConcert).toHaveBeenCalledWith(
      'firebase-token',
      'concert-1',
      { expectedVersion: 7, catalogStatus: 'archived' },
    );
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
  });

  it('closes a stale editor and keeps the conflict guidance visible', async () => {
    api.updateAdminConcert.mockRejectedValue({ response: { status: 409 } });
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const editButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text() === 'Edit');
    await editButton!.trigger('click');
    await wrapper.get('.editor').trigger('submit');
    await flushPromises();

    expect(wrapper.find('.editor').exists()).toBe(false);
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'editor was closed and the latest version was loaded',
    );
    expect(api.fetchAdminConcerts).toHaveBeenCalledTimes(2);
  });

  it('moves focus into the editor, closes with Escape, and restores focus', async () => {
    const wrapper = mount(AdminConcertsPage, { attachTo: document.body });
    await flushPromises();

    const editButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text() === 'Edit');
    (editButton!.element as HTMLElement).focus();
    await editButton!.trigger('click');
    await flushPromises();

    expect(document.activeElement).toBe(
      wrapper.get<HTMLButtonElement>('.close-button').element,
    );
    await wrapper.get('.editor').trigger('keydown', { key: 'Escape' });
    await flushPromises();

    expect(wrapper.find('.editor').exists()).toBe(false);
    expect(document.activeElement).toBe(editButton!.element);
  });

  it('displays the resolved poster preview in the edit modal', async () => {
    api.fetchAdminConcerts.mockResolvedValueOnce({
      data: [
        buildConcert({
          posterUrl: '/ingestion/uploads/sample-123/image',
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 25,
    });

    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    // Table row should not have broken thumbnail
    expect(wrapper.find('.concert-row__thumbnail').exists()).toBe(false);

    const editButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text() === 'Edit');
    await editButton!.trigger('click');
    await flushPromises();

    expect(wrapper.find('.poster-preview').exists()).toBe(true);
    const img = wrapper.get('.poster-thumbnail');
    expect(img.attributes('src')).toContain(
      '/ingestion/uploads/sample-123/image',
    );
  });

  it('filters catalog by approval status tab', async () => {
    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const pendingTab = wrapper
      .findAll('.approval-tabs button')
      .find((b) => b.text().includes('Pending Review'));
    expect(pendingTab).toBeDefined();

    await pendingTab!.trigger('click');
    await flushPromises();

    expect(api.fetchAdminConcerts).toHaveBeenLastCalledWith(
      'firebase-token',
      expect.objectContaining({
        approvalStatus: 'pending',
      }),
    );
  });

  it('selects concerts and executes bulk approval', async () => {
    api.fetchAdminConcerts.mockResolvedValue({
      data: [
        buildConcert({ id: 'c-1', title: 'Show One', isAdminApproved: false }),
        buildConcert({ id: 'c-2', title: 'Show Two', isAdminApproved: false }),
      ],
      total: 2,
      page: 1,
      pageSize: 25,
    });
    api.setBulkConcertApproval.mockResolvedValue({
      totalRequested: 2,
      updatedCount: 2,
      approved: true,
    });

    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    // Check row checkboxes
    const checkboxes = wrapper.findAll(
      '.concert-row__select input[type="checkbox"]',
    );
    expect(checkboxes).toHaveLength(2);

    await checkboxes[0]!.setValue(true);
    await checkboxes[1]!.setValue(true);
    await flushPromises();

    // Find and click approve selected button
    const approveBtn = wrapper
      .findAll('.bulk-toolbar button')
      .find((b) => b.text().includes('Approve Selected'));
    expect(approveBtn).toBeDefined();

    await approveBtn!.trigger('click');
    await flushPromises();

    expect(api.setBulkConcertApproval).toHaveBeenCalledWith(
      'firebase-token',
      ['c-1', 'c-2'],
      true,
    );
    expect(wrapper.text()).toContain('Successfully approved 2 concert(s).');
  });

  it('pre-fills and submits comma-separated lineupArtistNames from the Edit modal', async () => {
    api.fetchAdminConcerts.mockResolvedValue({
      data: [
        buildConcert({
          title: 'Yarn',
          lineup: [
            {
              performanceOrder: 1,
              performanceRole: 'support',
              band: { id: 'b-2', name: 'Old Support', slug: 'old-support' },
            },
            {
              performanceOrder: 0,
              performanceRole: 'headliner',
              band: { id: 'b-1', name: 'Yarn', slug: 'yarn' },
            },
          ],
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    api.updateAdminConcert.mockResolvedValue(
      buildConcert({ title: 'Yarn, Dune Dogs', version: 8 }),
    );

    const wrapper = mount(AdminConcertsPage);
    await flushPromises();

    const editButton = wrapper
      .findAll('.concert-row__actions button')
      .find((b) => b.text() === 'Edit');
    await editButton!.trigger('click');

    const lineupInput = wrapper.get<HTMLInputElement>(
      '[data-testid="edit-lineup-input"]',
    );
    expect(lineupInput.element.value).toBe('Yarn, Old Support');

    await lineupInput.setValue('Yarn, Dune Dogs');
    await wrapper.get('.editor').trigger('submit');
    await flushPromises();

    expect(api.updateAdminConcert).toHaveBeenCalledWith(
      'firebase-token',
      'concert-1',
      expect.objectContaining({
        expectedVersion: 7,
        lineupArtistNames: ['Yarn', 'Dune Dogs'],
      }),
    );
    expect(wrapper.find('.editor').exists()).toBe(false);
  });

  it('closes the Edit modal, clears temporary poster file state, and keeps the success banner visible after save', async () => {
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock-poster-preview');
    api.updateAdminConcert.mockResolvedValue(
      buildConcert({ title: 'Summer Jam', version: 8 }),
    );
    api.uploadConcertPoster.mockResolvedValue({
      uploadId: 'upload-2',
      posterUrl: '/ingestion/uploads/upload-2/image',
    });

    try {
      const wrapper = mount(AdminConcertsPage);
      await flushPromises();

      const editButton = wrapper
        .findAll('.concert-row__actions button')
        .find((b) => b.text() === 'Edit');
      await editButton!.trigger('click');

      const file = new File(['poster-bytes'], 'yarn-poster.jpg', {
        type: 'image/jpeg',
      });
      const fileInput = wrapper.get<HTMLInputElement>(
        '[data-testid="edit-poster-input"]',
      );
      Object.defineProperty(fileInput.element, 'files', {
        value: [file],
        configurable: true,
      });
      await fileInput.trigger('change');
      await flushPromises();

      expect(wrapper.text()).toContain('New image selected for upload.');
      expect(wrapper.text()).toContain('Selected: yarn-poster.jpg');

      await wrapper.get('.editor').trigger('submit');
      await flushPromises();

      expect(api.uploadConcertPoster).toHaveBeenCalledWith(
        'firebase-token',
        'concert-1',
        file,
      );
      expect(wrapper.find('.editor').exists()).toBe(false);
      expect(wrapper.get('[role="status"]').text()).toContain(
        'Saved changes and uploaded new poster for Summer Jam.',
      );

      // Reopening the edit modal must not retain temporary poster file state
      const editButtonAfter = wrapper
        .findAll('.concert-row__actions button')
        .find((b) => b.text() === 'Edit');
      await editButtonAfter!.trigger('click');
      await flushPromises();

      expect(wrapper.text()).not.toContain('New image selected for upload.');
      expect(wrapper.text()).not.toContain('Selected: yarn-poster.jpg');
    } finally {
      createObjectUrlSpy.mockRestore();
    }
  });

  describe('OPS-3 Proposal Queue: Rejection Modal, Alerts & Pagination', () => {
    async function openProposalsTab(wrapper: ReturnType<typeof mount>) {
      const tabButton = wrapper
        .findAll('.tab-btn')
        .find((btn) => btn.text().includes('Proposal Queue'));
      expect(tabButton).toBeDefined();
      await tabButton!.trigger('click');
      await flushPromises();
    }

    it('opens rejection modal with accessible details and cancels without sending rejection on Cancel button or Escape', async () => {
      const wrapper = mount(AdminConcertsPage);
      await flushPromises();
      await openProposalsTab(wrapper);

      expect(
        wrapper.find('[aria-labelledby="reject-dialog-title"]').exists(),
      ).toBe(false);

      // Click reject button on the staged proposal card
      const rejectButton = wrapper
        .findAll('.proposal-card__actions button')
        .find((btn) => btn.text() === 'Reject');
      expect(rejectButton).toBeDefined();
      await rejectButton!.trigger('click');
      await flushPromises();

      const modal = wrapper.find('[aria-labelledby="reject-dialog-title"]');
      expect(modal.exists()).toBe(true);
      expect(modal.text()).toContain('Reject proposal?');
      expect(modal.text()).toContain('Staged Indie Show');

      // 1. Cancel button must close modal without calling reject API
      const cancelButton = modal
        .findAll('button')
        .find((btn) => btn.text() === 'Cancel');
      await cancelButton!.trigger('click');
      await flushPromises();

      expect(
        wrapper.find('[aria-labelledby="reject-dialog-title"]').exists(),
      ).toBe(false);
      expect(api.rejectAdminProposal).not.toHaveBeenCalled();

      // Re-open and verify Escape key must close modal without sending rejection
      await rejectButton!.trigger('click');
      await flushPromises();
      expect(
        wrapper.find('[aria-labelledby="reject-dialog-title"]').exists(),
      ).toBe(true);

      await wrapper
        .find('.archive-dialog')
        .trigger('keydown', { key: 'Escape' });
      await flushPromises();

      expect(
        wrapper.find('[aria-labelledby="reject-dialog-title"]').exists(),
      ).toBe(false);
      expect(api.rejectAdminProposal).not.toHaveBeenCalled();
    });

    it('submits rejection with optional note and updates visible proposal view notice', async () => {
      const wrapper = mount(AdminConcertsPage);
      await flushPromises();
      await openProposalsTab(wrapper);

      const rejectButton = wrapper
        .findAll('.proposal-card__actions button')
        .find((btn) => btn.text() === 'Reject');
      await rejectButton!.trigger('click');
      await flushPromises();

      const modal = wrapper.find('[aria-labelledby="reject-dialog-title"]');
      const textarea = modal.get('textarea');
      await textarea.setValue('Event duplicate from artist official calendar');

      const confirmRejectBtn = modal
        .findAll('button')
        .find((btn) => btn.text() === 'Reject');
      await confirmRejectBtn!.trigger('click');
      await flushPromises();

      expect(api.rejectAdminProposal).toHaveBeenCalledWith(
        'firebase-token',
        'proposal-1',
        'Event duplicate from artist official calendar',
      );
      expect(
        wrapper.find('[aria-labelledby="reject-dialog-title"]').exists(),
      ).toBe(false);
      // Visible notice in proposals container
      expect(
        wrapper.get('.proposals-container [role="status"]').text(),
      ).toContain('Proposal rejected.');
    });

    it('handles rejection error state with actionable feedback in modal and visible proposal view', async () => {
      api.rejectAdminProposal.mockRejectedValueOnce({
        response: {
          status: 409,
          data: { message: 'Proposal was already decided.' },
        },
      });

      const wrapper = mount(AdminConcertsPage);
      await flushPromises();
      await openProposalsTab(wrapper);

      const rejectButton = wrapper
        .findAll('.proposal-card__actions button')
        .find((btn) => btn.text() === 'Reject');
      await rejectButton!.trigger('click');
      await flushPromises();

      const modal = wrapper.find('[aria-labelledby="reject-dialog-title"]');
      const confirmRejectBtn = modal
        .findAll('button')
        .find((btn) => btn.text() === 'Reject');
      await confirmRejectBtn!.trigger('click');
      await flushPromises();

      // Modal stays open with error message
      expect(modal.exists()).toBe(true);
      expect(modal.get('[role="alert"]').text()).toContain(
        'Proposal was already decided.',
      );
      // Visible alert in proposals container
      expect(
        wrapper.get('.proposals-container [role="alert"]').text(),
      ).toContain('Proposal was already decided.');
    });

    it('returns to the previous page after approving the last item on the final page', async () => {
      const response = (items: unknown[], total: number) => ({
        items,
        total,
        pendingCount: total,
      });
      api.fetchAdminProposals
        .mockResolvedValueOnce(response([buildProposal()], 26))
        .mockResolvedValueOnce(
          response([buildProposal({ id: 'last-item' })], 26),
        )
        .mockResolvedValueOnce(response([], 25))
        .mockResolvedValueOnce(response([buildProposal()], 25));
      api.approveAdminProposal.mockResolvedValueOnce({});
      const wrapper = mount(AdminConcertsPage);
      await flushPromises();
      await openProposalsTab(wrapper);
      await wrapper
        .get('.proposals-container .catalog-pagination button:last-child')
        .trigger('click');
      await flushPromises();
      const approve = wrapper
        .findAll('.proposal-card__actions button')
        .find((button) => button.text() === 'Approve');
      await approve!.trigger('click');
      await flushPromises();
      expect(api.fetchAdminProposals).toHaveBeenLastCalledWith(
        'firebase-token',
        expect.objectContaining({ page: 1 }),
      );
      expect(wrapper.get('.proposals-result-heading').text()).toContain(
        '1-1 of 25 proposals',
      );
    });

    it('paginates proposals, resets page and selection on filter change, and clears selection after actions', async () => {
      api.fetchAdminProposals
        .mockResolvedValueOnce({
          items: [buildProposal({ id: 'prop-page-1' })],
          total: 30,
          page: 1,
          pageSize: 25,
          pendingCount: 30,
          cancellationCount: 0,
          updateCount: 0,
          additionCount: 30,
        })
        .mockResolvedValueOnce({
          items: [
            buildProposal({
              id: 'prop-page-2',
              proposedPatch: { title: 'Page 2 Concert' },
            }),
          ],
          total: 30,
          page: 2,
          pageSize: 25,
          pendingCount: 30,
          cancellationCount: 0,
          updateCount: 0,
          additionCount: 30,
        })
        .mockResolvedValueOnce({
          items: [buildProposal({ id: 'prop-filter-reset' })],
          total: 5,
          page: 1,
          pageSize: 25,
          pendingCount: 5,
          cancellationCount: 5,
          updateCount: 0,
          additionCount: 0,
        });

      const wrapper = mount(AdminConcertsPage);
      await flushPromises();
      await openProposalsTab(wrapper);

      expect(api.fetchAdminProposals).toHaveBeenCalledWith('firebase-token', {
        status: 'pending',
        changeType: undefined,
        page: 1,
        pageSize: 25,
      });
      expect(wrapper.text()).toContain('1-1 of 30 proposals');

      // Select first proposal checkbox
      const checkbox = wrapper.get(
        '.proposal-card__checkbox input[type="checkbox"]',
      );
      await checkbox.setValue(true);
      await flushPromises();
      expect(
        wrapper.get('.proposals-actions .button--primary').text(),
      ).toContain('1-Click Batch Approve (1)');

      // Paginate to next page
      const nextButton = wrapper.get(
        '.proposals-container .catalog-pagination button:last-child',
      );
      await nextButton.trigger('click');
      await flushPromises();

      expect(api.fetchAdminProposals).toHaveBeenLastCalledWith(
        'firebase-token',
        {
          status: 'pending',
          changeType: undefined,
          page: 2,
          pageSize: 25,
        },
      );
      // Selection must be reset on page change
      expect(
        wrapper.get('.proposals-actions .button--primary').text(),
      ).toContain('1-Click Batch Approve (0)');

      // Select again on page 2
      const checkboxPage2 = wrapper.get(
        '.proposal-card__checkbox input[type="checkbox"]',
      );
      await checkboxPage2.setValue(true);
      await flushPromises();
      expect(
        wrapper.get('.proposals-actions .button--primary').text(),
      ).toContain('1-Click Batch Approve (1)');

      // Changing filter resets page to 1 and clears selection
      const changeTypeSelect = wrapper.findAll('.proposals-filters select')[1]!;
      await changeTypeSelect.setValue('cancellation');
      await flushPromises();

      expect(api.fetchAdminProposals).toHaveBeenLastCalledWith(
        'firebase-token',
        {
          status: 'pending',
          changeType: 'cancellation',
          page: 1,
          pageSize: 25,
        },
      );
      expect(
        wrapper.get('.proposals-actions .button--primary').text(),
      ).toContain('1-Click Batch Approve (0)');

      // Selecting duplicate change-type filter requests duplicate proposals
      expect(
        changeTypeSelect.find('option[value="duplicate"]').text(),
      ).toBe('Duplicates');
      await changeTypeSelect.setValue('duplicate');
      await flushPromises();

      expect(api.fetchAdminProposals).toHaveBeenLastCalledWith(
        'firebase-token',
        {
          status: 'pending',
          changeType: 'duplicate',
          page: 1,
          pageSize: 25,
        },
      );
    });

    it('renders stale conflicts and failed approval errors prominently in visible proposals view', async () => {
      api.batchApproveProposals.mockRejectedValueOnce({
        response: {
          status: 409,
          data: {
            message:
              'Another revision of this source event is already published. Reject the duplicate proposal and review changes against the published concert.',
          },
        },
      });

      const wrapper = mount(AdminConcertsPage);
      await flushPromises();
      await openProposalsTab(wrapper);

      // Select proposal and trigger batch approve
      const checkbox = wrapper.get(
        '.proposal-card__checkbox input[type="checkbox"]',
      );
      await checkbox.setValue(true);
      await flushPromises();

      const batchButton = wrapper.get('.proposals-actions .button--primary');
      await batchButton.trigger('click');
      await flushPromises();

      const alert = wrapper.get('.proposals-container [role="alert"]');
      expect(alert.text()).toContain(
        'Another revision of this source event is already published. Reject the duplicate proposal and review changes against the published concert.',
      );
    });
  });
});

function buildProposal(overrides: Record<string, unknown> = {}) {
  return {
    id: 'proposal-1',
    sourceId: 'ezvibes-gcal',
    sourceEventId: 'event-1',
    sourceFingerprint: 'fingerprint-1',
    changeType: 'addition',
    status: 'pending',
    proposedPatch: {
      title: 'Staged Indie Show',
      startsAt: '2026-09-01T20:00:00.000Z',
      venue: { name: "Cat's Cradle" },
    },
    fieldDiffs: {},
    completenessPassed: true,
    verificationMode: 'deterministic',
    createdAt: '2026-08-01T12:00:00.000Z',
    updatedAt: '2026-08-01T12:00:00.000Z',
    ...overrides,
  };
}

function buildConcert(overrides: Record<string, unknown> = {}) {
  return {
    id: 'concert-1',
    title: 'Summer Jam',
    genre: 'Rock',
    startsAt: '2026-08-15T23:00:00.000Z',
    endsAt: '2026-08-16T02:00:00.000Z',
    venue: { id: 'venue-1', name: 'The Pour House', city: 'Raleigh' },
    lineup: [],
    sets: [],
    description: 'Live downtown.',
    catalogStatus: 'active',
    isFeatured: true,
    editorialLockedAt: null,
    version: 7,
    syncSource: {
      source: 'google_calendar',
      calendarId: 'primary',
      calendarEventId: 'event-1',
    },
    ...overrides,
  };
}

async function selectGenre(
  wrapper: ReturnType<typeof mount<typeof AdminConcertsPage>>,
  query: string,
  expectedOption: string,
) {
  const input = wrapper.get<HTMLInputElement>('[role="combobox"]');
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
