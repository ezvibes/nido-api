import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import AdminAgentSupervisorPage from './AdminAgentSupervisorPage.vue';

const mockGetIdToken = vi.fn().mockResolvedValue('mock-firebase-token');
const mockUser = ref<{ email: string; getIdToken?: any } | null>({
  email: 'admin@ezvibes.co',
  getIdToken: mockGetIdToken,
});
const mockFetchStatus = vi.fn();
const mockResolveAction = vi.fn();
const mockSteerAgent = vi.fn();
const mockFetchOpsRuns = vi.fn().mockResolvedValue([]);
const mockFetchOpsApprovals = vi.fn().mockResolvedValue([]);
const mockResolveOpsApproval = vi.fn();
const mockTriggerDeltaRefresh = vi.fn();

vi.mock('../composables/useAuth', () => ({
  useAuth: () => ({
    user: mockUser,
    getIdToken: mockGetIdToken,
  }),
}));

vi.mock('../utils/admin', () => ({
  isAdminEmail: (email?: string | null) => email === 'admin@ezvibes.co',
}));

vi.mock('../composables/useApi', () => ({
  fetchAgentSupervisorStatus: (...args: any[]) => mockFetchStatus(...args),
  resolveAgentActionItem: (...args: any[]) => mockResolveAction(...args),
  steerAgentSession: (...args: any[]) => mockSteerAgent(...args),
  fetchAgentOpsRuns: (...args: any[]) => mockFetchOpsRuns(...args),
  fetchAgentOpsApprovals: (...args: any[]) => mockFetchOpsApprovals(...args),
  resolveAgentOpsApproval: (...args: any[]) => mockResolveOpsApproval(...args),
  triggerEditionDeltaRefresh: (...args: any[]) =>
    mockTriggerDeltaRefresh(...args),
}));

const sampleSnapshot = {
  summary: {
    environment: 'development',
    generatedAt: '2026-11-01T18:00:00.000Z',
    fixtureMode: true,
    freshness: {
      status: 'fresh',
      checkedAt: '2026-11-01T18:00:00.000Z',
      sources: {
        agentSessions: 'ok',
        ingestionPipeline: 'ok',
        memoryStore: 'ok',
      },
      warnings: [],
    },
    kpis: {
      activeRuns: 1,
      waitingForApproval: 2,
      attentionCount: 2,
      staleRuns: 0,
      completionRate24h: 100,
      completionRate7d: 95,
      totalRuns24h: 4,
      totalRuns7d: 12,
      medianDurationMs7d: 2400,
      p95DurationMs7d: 8200,
      oldestApprovalAgeMinutes: 14,
    },
    usage24h: {
      modelCalls: 5,
      toolCalls: 9,
      measuredTokens: 4200,
      measuredCostUsd: 0.0008,
      availabilityNote: 'Measured tokens only.',
    },
  },
  agents: [
    {
      key: 'frankfurt',
      name: 'Frankfurt',
      cityCode: 'FRA',
      role: 'Mission Coordinator',
      responsibility: 'Owns mission scope and acceptance synthesis.',
      readiness: 'operating_role',
      readinessLabel: 'Operating role',
      status: 'IDLE',
      model: 'gemini-3.6-flash',
      documentationPath: 'developer-docs/frankfurt.md',
      expectedMaxRuntimeSeconds: null,
      supportedWorkflows: ['Mission orchestration'],
      tools: ['verifyMissionAcceptance'],
      currentTask: null,
      lastVerifiedOutcome: {
        summary: 'Documented operating contract active',
        status: 'verified',
        timestamp: '2026-11-01T18:00:00.000Z',
      },
      nextAction: {
        label: 'Inspect missions',
        route: '/admin/agents?tab=missions',
      },
    },
    {
      key: 'firenze',
      name: 'Firenze',
      cityCode: 'FLR',
      role: 'Newsletter Curation Agent',
      responsibility: 'Curates Weekly Top Picks and stages Beehiiv drafts.',
      readiness: 'available_runtime',
      readinessLabel: 'Available runtime',
      status: 'WAITING_FOR_HUMAN',
      model: 'gemini-3.6-flash',
      documentationPath: '.agents/skills/firenze-newsletter/SKILL.md',
      expectedMaxRuntimeSeconds: 120,
      supportedWorkflows: ['Weekly Top Picks Curation'],
      tools: ['fetchApprovedConcerts', 'stageBeehiivDraft'],
      currentTask: {
        runId: 'run-firenze-1',
        workflow: 'Weekly Top Picks Curation',
        missionSummary: 'Curate Nov Week 1 Newsletter',
        activeStep: 'Paused at Beehiiv confirmation gate',
        startedAt: '2026-11-01T17:50:00.000Z',
        elapsedMs: 8400,
        modelCalls: 2,
        toolCalls: 4,
        estimatedTokens: 4120,
        delegatedFrom: 'Frankfurt',
      },
      lastVerifiedOutcome: null,
      nextAction: {
        label: 'Review 1 pending item(s)',
        route: '/admin/agents?tab=attention',
        actionItemCount: 1,
      },
    },
    {
      key: 'rdu',
      name: 'RDU',
      cityCode: 'RDU',
      role: 'Senior Software Engineer & QA Builder',
      responsibility:
        'Implements code, executes QA test suites, repairs hygiene, and stages pull requests.',
      readiness: 'available_runtime',
      readinessLabel: 'Available runtime',
      status: 'IDLE',
      model: 'gemini-3.6-flash',
      documentationPath: '.agents/skills/rdu-builder/SKILL.md',
      expectedMaxRuntimeSeconds: 300,
      supportedWorkflows: ['Feature development & QA builder'],
      tools: [
        'readFile',
        'writeFile',
        'editFile',
        'listFiles',
        'testRunner',
        'selfHealingHygiene',
        'diffChecker',
        'terminalExecution',
      ],
      currentTask: null,
      lastVerifiedOutcome: null,
      nextAction: {
        label: 'Dispatch mission',
        route: '/admin/agents?tab=missions',
      },
    },
  ],
  actionItems: [
    {
      id: 'firenze-draft-1',
      type: 'firenze_newsletter_draft',
      agentKey: 'firenze',
      agentName: 'Firenze',
      status: 'pending',
      priority: 'high',
      title: 'Approve Weekly Top Picks Draft',
      summary: 'Firenze curated 6 concerts.',
      createdAt: '2026-11-01T17:50:00.000Z',
      ageMinutes: 14,
      runId: 'run-firenze-1',
      newsletterDraft: {
        title: 'Triangle Top Picks',
        dateRangeLabel: 'Nov 1-8',
        concertsCount: 6,
        htmlPreview: '<h2>Triangle Picks</h2>',
        targetSystem: 'beehiiv',
      },
      supportedActions: ['approve_beehiiv_draft', 'reject_with_feedback'],
    },
    {
      id: 'frankfurt-pr-fixture-176',
      type: 'frankfurt_mission_pr',
      agentKey: 'frankfurt',
      agentName: 'Frankfurt',
      status: 'pending',
      priority: 'high',
      title: 'Review Autonomous Overnight Build: Issue #176',
      summary: 'Frankfurt autonomously implemented issue #176.',
      createdAt: '2026-11-01T17:55:00.000Z',
      ageMinutes: 8,
      runId: 'fixture-run-frankfurt-176',
      missionPr: {
        issueNumber: 176,
        issueTitle: 'Transition autonomous overnight builds to Frankfurt',
        prUrl: 'https://github.com/ezvibes/nido-api/pull/177',
        branchName: 'feat/frankfurt-issue-176',
        diffStat: '8 files changed, 450 insertions(+)',
        summary: 'Transitioned overnight builds to Frankfurt.',
        rubric: {
          optimizations: ['Opt 1', 'Opt 2', 'Opt 3'],
          concern: 'Concern 1',
        },
      },
      supportedActions: ['approve_pr', 'reject_with_feedback'],
    },
  ],
  recentRuns: [
    {
      id: 'run-firenze-1',
      agentKey: 'firenze',
      agentName: 'Firenze',
      workflow: 'Weekly Top Picks Curation',
      missionKey: 'NIDO-002',
      title: 'Curate Nov Week 1 Newsletter',
      status: 'waiting_for_approval',
      isStale: false,
      initiator: 'admin',
      model: 'gemini-3.6-flash',
      startedAt: '2026-11-01T17:50:00.000Z',
      updatedAt: '2026-11-01T17:51:00.000Z',
      completedAt: null,
      durationMs: 8400,
      modelCalls: 2,
      toolCalls: 4,
      inputTokens: 3000,
      outputTokens: 1120,
      estimatedCostUsd: 0.0006,
      inputSummary: 'Nov 1-8',
      outputSummary: 'Waiting for Beehiiv confirmation',
      errorCategory: null,
      evidenceLinks: [],
      events: [
        {
          id: 'evt-1',
          sequence: 1,
          timestamp: '2026-11-01T17:50:00.000Z',
          agentKey: 'firenze',
          runId: 'run-firenze-1',
          type: 'tool_call',
          title: 'Tool Call: fetchApprovedConcerts',
          summary: 'Fetched 6 concerts',
          toolName: 'fetchApprovedConcerts',
          arguments: { topPicksOnly: true },
          latencyMs: 120,
          httpStatus: 200,
          status: 'ok',
        },
      ],
    },
    {
      id: 'fixture-run-rdu-001',
      agentKey: 'rdu',
      agentName: 'RDU',
      workflow: 'Autonomous Feature Engineering & QA Builder',
      missionKey: 'NIDO-004',
      title: 'Issue #181: Define and implement RDU dedicated developer agent',
      status: 'waiting_for_approval',
      isStale: false,
      initiator: 'agent:rdu',
      model: 'gemini-3.8-flash',
      startedAt: '2026-11-01T17:55:00.000Z',
      updatedAt: '2026-11-01T17:59:00.000Z',
      completedAt: null,
      durationMs: 38200,
      modelCalls: 4,
      toolCalls: 9,
      inputTokens: 4120,
      outputTokens: 1180,
      estimatedCostUsd: 0.0009,
      inputSummary: 'Issue #181',
      outputSummary: 'Staged PR #182 with 10 files changed',
      errorCategory: null,
      evidenceLinks: [],
      events: [
        {
          id: 'rdu-evt-1',
          sequence: 1,
          timestamp: '2026-11-01T17:55:00.000Z',
          agentKey: 'rdu',
          runId: 'fixture-run-rdu-001',
          type: 'tool_call',
          title: 'Tool Call: readFile',
          summary: 'Inspected src/apis/agents/agent-supervisor.service.ts',
          toolName: 'readFile',
          arguments: {
            filePath: 'src/apis/agents/agent-supervisor.service.ts',
          },
          status: 'ok',
        },
      ],
    },
  ],
  missions: [
    {
      missionKey: 'NIDO-001',
      title: 'Async Poster Ingestion & Human Publication Pipeline',
      coordinator: 'Frankfurt',
      integrationSpecialist: 'Innsbruck',
      status: 'completed',
      summary: 'End-to-end multimodal poster extraction.',
      completedSlices: 5,
      totalSlices: 5,
      blocker: null,
      nextStep: 'Start v2 extraction enhancements.',
      linkedIssues: [],
      linkedPrs: [],
      evidence: [
        {
          label: 'Direct VPC Egress verified',
          verified: true,
          detail: 'Cloud Run revision healthy.',
        },
      ],
    },
  ],
};

describe('AdminAgentSupervisorPage.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser.value = { email: 'admin@ezvibes.co' };
    mockFetchStatus.mockResolvedValue(sampleSnapshot);
    mockResolveAction.mockResolvedValue({
      id: 'firenze-draft-1',
      status: 'resolved',
      action: 'approve_beehiiv_draft',
      result: { staged: true },
    });
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  it('renders KPI signals, fleet roster cards, and honest readiness labels for admin users', async () => {
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    expect(wrapper.get('[data-testid="kpi-active-runs"]').text()).toBe('1');
    expect(wrapper.get('[data-testid="kpi-waiting-approval"]').text()).toBe(
      '2',
    );
    expect(wrapper.get('[data-testid="kpi-completion-rate"]').text()).toBe(
      '95%',
    );

    const frankfurtCard = wrapper.get('[data-testid="agent-card-frankfurt"]');
    expect(frankfurtCard.text()).toContain('Operating role');
    expect(frankfurtCard.text()).toContain('IDLE');

    const firenzeCard = wrapper.get('[data-testid="agent-card-firenze"]');
    expect(firenzeCard.text()).toContain('Available runtime');
    expect(firenzeCard.text()).toContain('WAITING FOR HUMAN');
  });

  it('switches to Decision Center tab and resolves a Firenze newsletter draft approval gate', async () => {
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="tab-attention"]').trigger('click');
    expect(wrapper.find('[data-testid="firenze-draft-gate"]').exists()).toBe(
      true,
    );

    await wrapper
      .get('[data-testid="approve-draft-firenze-draft-1"]')
      .trigger('click');
    await flushPromises();

    expect(mockResolveAction).toHaveBeenCalledWith(
      'mock-firebase-token',
      'firenze-draft-1',
      expect.objectContaining({
        action: 'approve_beehiiv_draft',
      }),
    );
  });

  it('switches to Decision Center tab and resolves a Frankfurt mission PR approval gate', async () => {
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="tab-attention"]').trigger('click');
    expect(wrapper.find('[data-testid="frankfurt-pr-gate"]').exists()).toBe(
      true,
    );

    await wrapper
      .get('[data-testid="approve-pr-frankfurt-pr-fixture-176"]')
      .trigger('click');
    await flushPromises();

    expect(mockResolveAction).toHaveBeenCalledWith(
      'mock-firebase-token',
      'frankfurt-pr-fixture-176',
      expect.objectContaining({
        action: 'approve_pr',
      }),
    );
  });

  it('opens the Glass Box trace inspector drawer when clicking Inspect Trace & Tools', async () => {
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="inspect-agent-firenze"]').trigger('click');
    const drawer = wrapper.get('[data-testid="inspector-drawer"]');
    expect(drawer.text()).toContain('Tool Call: fetchApprovedConcerts');
  });

  it('blocks non-admin users from loading supervisor data', async () => {
    mockUser.value = { email: 'fan@example.com' };
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('Admin Authorization Required');
    expect(mockFetchStatus).not.toHaveBeenCalled();
  });

  it('renders RDU Engineering & Build Station on the Overview tab in idle state and copies CLI command', async () => {
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    const banner = wrapper.find('[data-testid="rdu-station-banner"]');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('RDU Engineering & Build Station');
    expect(banner.text()).toContain('Dedicated Software Engineer & QA Builder');

    const idleBox = wrapper.find('[data-testid="rdu-idle-box"]');
    expect(idleBox.exists()).toBe(true);
    expect(idleBox.text()).toContain('npm run dev:rdu -- --issue');

    const copyBtn = idleBox.find('button');
    await copyBtn.trigger('click');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'npm run dev:rdu -- --issue ',
    );
  });

  it('renders RDU Station with active task progress when RDU is running', async () => {
    const snapshotWithActiveTask = JSON.parse(JSON.stringify(sampleSnapshot));
    const rdu = snapshotWithActiveTask.agents.find((a: any) => a.key === 'rdu');
    rdu.status = 'BUSY';
    rdu.currentTask = {
      runId: 'rdu-run-101',
      workflow: 'Feature development & QA builder',
      missionSummary: 'Implement multi-modal poster sync in Vue',
      activeStep: 'Running shared test suites & hygiene check',
      startedAt: '2026-11-01T17:55:00.000Z',
      elapsedMs: 45000,
      modelCalls: 6,
      toolCalls: 14,
    };
    mockFetchStatus.mockResolvedValueOnce(snapshotWithActiveTask);

    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    const activeBox = wrapper.find('[data-testid="rdu-active-task-box"]');
    expect(activeBox.exists()).toBe(true);
    expect(activeBox.text()).toContain(
      'Implement multi-modal poster sync in Vue',
    );
    expect(activeBox.text()).toContain(
      'Running shared test suites & hygiene check',
    );
    expect(activeBox.text()).toContain('6 model calls');
    expect(activeBox.text()).toContain('14 tool calls');
  });

  it('renders RDU Station with staged PR details and copies PR link to clipboard', async () => {
    const snapshotWithStagedPr = JSON.parse(JSON.stringify(sampleSnapshot));
    snapshotWithStagedPr.actionItems.push({
      id: 'rdu-pr-181',
      type: 'frankfurt_mission_pr',
      agentKey: 'rdu',
      agentName: 'RDU',
      status: 'pending',
      priority: 'high',
      title: 'Review RDU Developer Agent Implementation: Issue #181',
      summary: 'RDU autonomously implemented and verified issue #181.',
      createdAt: '2026-11-01T18:00:00.000Z',
      ageMinutes: 2,
      runId: 'rdu-run-181',
      missionPr: {
        issueNumber: 181,
        issueTitle: 'Define and implement RDU builder agent',
        prUrl: 'https://github.com/ezvibes/nido-api/pull/182',
        branchName: 'feat/rdu-developer-agent',
        diffStat: '10 files changed, 950 insertions(+)',
        summary: 'RDU dedicated developer agent implementation.',
      },
      supportedActions: ['approve_pr', 'reject_with_feedback'],
    });
    mockFetchStatus.mockResolvedValueOnce(snapshotWithStagedPr);

    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    const stagedBox = wrapper.find('[data-testid="rdu-staged-pr-box"]');
    expect(stagedBox.exists()).toBe(true);
    expect(stagedBox.text()).toContain(
      'Review RDU Developer Agent Implementation: Issue #181',
    );
    expect(stagedBox.text()).toContain('10 files changed, 950 insertions(+)');

    const copyBtn = wrapper.find('[data-testid="rdu-copy-pr-btn"]');
    expect(copyBtn.exists()).toBe(true);
    await copyBtn.trigger('click');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'https://github.com/ezvibes/nido-api/pull/182',
    );
    expect(wrapper.text()).toContain('Pull Request URL copied to clipboard.');

    const openLink = wrapper.find('[data-testid="rdu-open-pr-link"]');
    expect(openLink.exists()).toBe(true);
    expect(openLink.attributes('href')).toBe(
      'https://github.com/ezvibes/nido-api/pull/182',
    );
  });

  it('copies PR link from the pending PR gate in the Decision Center tab', async () => {
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="tab-attention"]').trigger('click');
    const copyPrBtn = wrapper.find('[data-testid="copy-pr-link-btn"]');
    expect(copyPrBtn.exists()).toBe(true);

    await copyPrBtn.trigger('click');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'https://github.com/ezvibes/nido-api/pull/177',
    );
  });

  it('opens the Glass Box trace inspector drawer when clicking Inspect Trace & Tools for RDU', async () => {
    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="inspect-agent-rdu"]').trigger('click');
    const drawer = wrapper.get('[data-testid="inspector-drawer"]');
    expect(drawer.text()).toContain('Tool Call: readFile');
  });

  it('displays durable NIDO-003 runs & pending approvals and resolves approval with note', async () => {
    mockFetchOpsRuns.mockResolvedValueOnce([
      {
        id: 'ops-run-1',
        agentKey: 'firenze',
        workflowId: 'nido-003.social-concepts',
        missionKey: 'NIDO-003',
        status: 'waiting_for_approval',
        inputSummary: {},
        outputSummary: null,
        startedAt: '2026-11-29T18:00:00.000Z',
        completedAt: null,
        createdAt: '2026-11-29T18:00:00.000Z',
        updatedAt: '2026-11-29T18:00:00.000Z',
        events: [
          {
            id: 'evt-1',
            runId: 'ops-run-1',
            sequence: 1,
            eventType: 'approval_requested',
            message:
              'Staged 1 social concept approval request for human review.',
            payload: {},
            createdAt: '2026-11-29T18:00:00.000Z',
          },
        ],
        approvalRequests: [],
      },
    ]);
    mockFetchOpsApprovals.mockResolvedValueOnce([
      {
        id: 'ops-app-1',
        runId: 'ops-run-1',
        status: 'pending',
        outputType: 'social_concept',
        title: 'Weekly NC Show Guide: 2026-11-29',
        summary: '3 verified NC shows across Carrboro',
        payload: {
          editableCaptionDraft: 'Catch Indigo Echoes live in Carrboro!',
          slideOrReelStructure: [
            'Slide 1: Upcoming NC Shows',
            'Slide 2: Indigo Echoes at Cats Cradle',
          ],
          primaryCta: 'Grab tickets via link in bio.',
          accompanyingStory: 'Story countdown sticker',
          newsletterConnection: 'Mirrors Weekly Top Picks.',
          timelinessRationale: 'Timed for this weekend.',
          sourceFacts: [
            {
              title: 'Indigo Echoes',
              venueName: "Cat's Cradle",
              localDate: '2026-12-01',
            },
          ],
          missingDetails: ['missing_poster_media'],
        },
        decidedByUserId: null,
        decisionNote: null,
        decidedAt: null,
        createdAt: '2026-11-29T18:00:00.000Z',
        updatedAt: '2026-11-29T18:00:00.000Z',
      },
    ]);
    mockResolveOpsApproval.mockResolvedValueOnce({
      approval: {
        id: 'ops-app-1',
        title: 'Weekly NC Show Guide: 2026-11-29',
        status: 'approved',
      },
      run: { id: 'ops-run-1', status: 'succeeded' },
    });
    mockFetchOpsRuns.mockResolvedValueOnce([]);
    mockFetchOpsApprovals.mockResolvedValueOnce([]);

    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    expect(mockFetchOpsApprovals).toHaveBeenCalledWith('mock-firebase-token', {
      status: 'pending',
      limit: 50,
    });

    const opsSection = wrapper.get('[data-testid="nido-003-ops-section"]');
    expect(opsSection.text()).toContain('NIDO-003 Jobs & Pending Approvals');
    expect(opsSection.text()).toContain('nido-003.social-concepts');
    expect(opsSection.text()).toContain('Weekly NC Show Guide: 2026-11-29');
    expect(opsSection.text()).toContain('missing_poster_media');

    const preview = opsSection.get('[data-testid="ops-content-preview"]');
    expect(preview.text()).toContain('Catch Indigo Echoes live in Carrboro!');
    expect(preview.text()).toContain('Slide 2: Indigo Echoes at Cats Cradle');
    expect(preview.text()).toContain('Grab tickets via link in bio.');
    expect(preview.text()).toContain('Story countdown sticker');
    expect(preview.text()).toContain('Mirrors Weekly Top Picks.');
    expect(preview.text()).toContain('Timed for this weekend.');

    const noteInput = wrapper.get('[data-testid="ops-note-ops-app-1"]');
    await noteInput.setValue('Ready for Muse staging');
    await wrapper.get('[data-testid="ops-approve-ops-app-1"]').trigger('click');
    await flushPromises();

    expect(mockResolveOpsApproval).toHaveBeenCalledWith(
      'mock-firebase-token',
      'ops-app-1',
      {
        status: 'approved',
        decisionNote: 'Ready for Muse staging',
      },
    );
    expect(wrapper.text()).toContain('marked approved');
  });

  it('supports Load more pending approvals pagination and non-destructive ops error retry', async () => {
    const fiftyPending = Array.from({ length: 50 }, (_, idx) => ({
      id: `ops-app-${idx + 1}`,
      runId: 'ops-run-1',
      status: 'pending' as const,
      outputType: 'social_concept',
      title: `Concept ${idx + 1}`,
      summary: 'Summary',
      payload: {},
      decidedByUserId: null,
      decisionNote: null,
      decidedAt: null,
      createdAt: '2026-11-29T18:00:00.000Z',
      updatedAt: '2026-11-29T18:00:00.000Z',
    }));

    mockFetchOpsRuns.mockResolvedValueOnce([]);
    mockFetchOpsApprovals.mockResolvedValueOnce(fiftyPending);

    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    const loadMoreBtn = wrapper.get('[data-testid="ops-load-more-approvals"]');
    mockFetchOpsApprovals.mockRejectedValueOnce(new Error('Ops timeout'));
    await loadMoreBtn.trigger('click');
    await flushPromises();

    const errorBanner = wrapper.get('[data-testid="ops-error-banner"]');
    expect(errorBanner.text()).toContain('Ops timeout');
    expect(wrapper.find('[data-testid="ops-retry-btn"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Concept 1');

    mockFetchOpsApprovals.mockResolvedValueOnce([
      {
        ...fiftyPending[0],
        id: 'ops-app-51',
        title: 'Concept 51',
      },
    ]);
    await wrapper
      .get('[data-testid="ops-load-more-approvals"]')
      .trigger('click');
    await flushPromises();

    expect(mockFetchOpsApprovals).toHaveBeenLastCalledWith(
      'mock-firebase-token',
      { status: 'pending', limit: 50, offset: 50 },
    );
    expect(wrapper.text()).toContain('Concept 51');
    expect(
      wrapper.find('[data-testid="ops-load-more-approvals"]').exists(),
    ).toBe(false);
  });

  it('triggers Monday Delta Refresh from /admin/agents, reloads supervisor snapshot, supports forceOverwrite + Beehiiv editor link, and handles fallback_pack_only retry', async () => {
    mockTriggerDeltaRefresh
      .mockResolvedValueOnce({
        windowKey: '2026-11-03',
        dateRangeLabel: 'Tuesday, Nov 3, 2026 - Tuesday, Nov 10, 2026',
        runId: 'run-delta-1',
        approvalRequestId: 'app-delta-1',
        starterDraftStatus: 'external_edit_conflict',
        conflict: true,
        refusedConfirmed: false,
        canForceOverwrite: true,
        message: 'Draft was edited externally in Beehiiv.',
        edition: {
          id: 'ed-1',
          windowKey: '2026-11-03',
          status: 'draft',
          beehiivPostId: 'post_1',
          draftStagedAt: null,
          featuredConcertIds: [],
        },
        editorialPackSummary: {
          totalCandidates: 2,
          horizonCandidates: 1,
          coBillNotesCount: 0,
          socialConceptsCount: 0,
        },
      })
      .mockResolvedValueOnce({
        windowKey: '2026-11-03',
        dateRangeLabel: 'Tuesday, Nov 3, 2026 - Tuesday, Nov 10, 2026',
        runId: 'run-delta-2',
        approvalRequestId: 'app-delta-1',
        starterDraftStatus: 'staged',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        message: 'Updated Beehiiv [SUNDAY DRAFT] post_1.',
        edition: {
          id: 'ed-1',
          windowKey: '2026-11-03',
          status: 'draft',
          beehiivPostId: 'post_1',
          draftStagedAt: '2026-11-02T12:00:00.000Z',
          featuredConcertIds: [],
        },
        editorialPackSummary: {
          totalCandidates: 2,
          horizonCandidates: 1,
          coBillNotesCount: 0,
          socialConceptsCount: 0,
        },
        beehiiv: {
          action: 'updated',
          postId: 'post_1',
          editUrl: 'https://app.beehiiv.com/posts/1/edit',
        },
      })
      .mockResolvedValueOnce({
        windowKey: '2026-11-03',
        dateRangeLabel: 'Tuesday, Nov 3, 2026 - Tuesday, Nov 10, 2026',
        runId: 'run-delta-3',
        approvalRequestId: 'app-delta-1',
        starterDraftStatus: 'fallback_pack_only',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        message: 'Starter draft timed out; retryable.',
        edition: {
          id: 'ed-1',
          windowKey: '2026-11-03',
          status: 'draft',
          beehiivPostId: null,
          draftStagedAt: null,
          featuredConcertIds: [],
        },
        editorialPackSummary: {
          totalCandidates: 2,
          horizonCandidates: 1,
          coBillNotesCount: 0,
          socialConceptsCount: 0,
        },
      });

    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();
    const initialStatusCalls = mockFetchStatus.mock.calls.length;

    await wrapper
      .get('[data-testid="supervisor-delta-refresh-btn"]')
      .trigger('click');
    await flushPromises();

    expect(mockTriggerDeltaRefresh).toHaveBeenCalledWith(
      'mock-firebase-token',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      { forceOverwrite: false, skipSourceSync: true },
    );
    expect(mockFetchStatus.mock.calls.length).toBe(initialStatusCalls + 1);
    expect(
      wrapper.get('[data-testid="supervisor-delta-conflict-banner"]').text(),
    ).toContain('external_edit_conflict');
    expect(
      wrapper.find('[data-testid="supervisor-dismiss-delta-btn"]').exists(),
    ).toBe(true);

    await wrapper
      .get('[data-testid="supervisor-force-overwrite-btn"]')
      .trigger('click');
    await flushPromises();

    expect(mockTriggerDeltaRefresh).toHaveBeenLastCalledWith(
      'mock-firebase-token',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      { forceOverwrite: true, skipSourceSync: true },
    );
    expect(mockFetchStatus.mock.calls.length).toBe(initialStatusCalls + 2);
    expect(
      wrapper.get('[data-testid="action-feedback-banner"]').text(),
    ).toContain('Updated Beehiiv [SUNDAY DRAFT] post_1.');
    expect(
      wrapper
        .get('[data-testid="supervisor-delta-beehiiv-link"]')
        .attributes('href'),
    ).toBe('https://app.beehiiv.com/posts/1/edit');

    // Fallback pack-only shows warning + Retry button (not green success banner)
    await wrapper
      .get('[data-testid="supervisor-delta-refresh-btn"]')
      .trigger('click');
    await flushPromises();
    expect(
      wrapper.find('[data-testid="action-feedback-banner"]').exists(),
    ).toBe(false);
    expect(
      wrapper
        .find('[data-testid="supervisor-retry-starter-draft-btn"]')
        .exists(),
    ).toBe(true);
  });

  it('surfaces cachedInputTokens and cache hit % across KPI summary, durable opsRuns, Activity runs, and Run Inspector', async () => {
    const cachedSnapshot = JSON.parse(JSON.stringify(sampleSnapshot));
    cachedSnapshot.summary.usage24h.measuredCachedInputTokens = 4800;
    cachedSnapshot.summary.usage24h.cacheHitPercent = 67.4;
    cachedSnapshot.recentRuns[0].cachedInputTokens = 2400;
    cachedSnapshot.recentRuns[0].cacheHitPercent = 80;
    cachedSnapshot.recentRuns[1].cachedInputTokens = null;
    cachedSnapshot.recentRuns[1].cacheHitPercent = null;
    mockFetchStatus.mockResolvedValueOnce(cachedSnapshot);

    mockFetchOpsRuns.mockResolvedValueOnce([
      {
        id: 'ops-run-cached',
        agentKey: 'firenze',
        workflowId: 'firenze.newsletter.generate',
        missionKey: 'NIDO-003',
        status: 'succeeded',
        inputSummary: {},
        outputSummary: null,
        usageTotals: {
          inputTokens: 10000,
          cachedInputTokens: 8000,
          outputTokens: 1000,
          totalTokens: 11000,
          estimatedCostUsd: 0.0037,
          modelName: 'gemini-3.6-flash',
          provider: 'google-gemini',
        },
        startedAt: '2026-11-29T18:00:00.000Z',
        completedAt: '2026-11-29T18:01:00.000Z',
        createdAt: '2026-11-29T18:00:00.000Z',
        updatedAt: '2026-11-29T18:01:00.000Z',
        events: [],
        approvalRequests: [],
      },
      {
        id: 'ops-run-uncached',
        agentKey: 'munchen',
        workflowId: 'munchen.venue-scout',
        missionKey: null,
        status: 'succeeded',
        inputSummary: {},
        outputSummary: null,
        usageTotals: {
          inputTokens: 'unavailable',
          outputTokens: 'unavailable',
          totalTokens: 'unavailable',
          estimatedCostUsd: 'unavailable',
        },
        startedAt: '2026-11-29T17:00:00.000Z',
        completedAt: '2026-11-29T17:01:00.000Z',
        createdAt: '2026-11-29T17:00:00.000Z',
        updatedAt: '2026-11-29T17:01:00.000Z',
        events: [],
        approvalRequests: [],
      },
    ]);

    const wrapper = mount(AdminAgentSupervisorPage, {
      global: {
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
        },
      },
    });
    await flushPromises();

    // 1. 24h KPI card displays aggregate cache hit %
    expect(wrapper.get('[data-testid="kpi-cache-hit"]').text()).toContain(
      '67.4% cache hit',
    );

    // 2. Durable opsRuns card displays measured input tokens + cache hit % + cost
    const cachedOpsUsage = wrapper.get(
      '[data-testid="ops-run-usage-ops-run-cached"]',
    );
    expect(cachedOpsUsage.text()).toBe('10,000 in (80% cached) · $0.0037');
    expect(
      wrapper.find('[data-testid="ops-run-usage-ops-run-uncached"]').exists(),
    ).toBe(false);

    // 3. Activity & Runs table displays cached tokens for cached runs and hides for uncached runs
    await wrapper.get('[data-testid="tab-activity"]').trigger('click');
    expect(wrapper.get('[data-testid="run-cache-run-firenze-1"]').text()).toBe(
      '2,400 cached (80%)',
    );
    expect(
      wrapper.find('[data-testid="run-cache-fixture-run-rdu-001"]').exists(),
    ).toBe(false);

    // 4. Run Inspector drawer displays cached telemetry when available and Unavailable when null
    await wrapper
      .get('[data-testid="open-run-run-firenze-1"]')
      .trigger('click');
    expect(
      wrapper.get('[data-testid="inspector-cache-telemetry"]').text(),
    ).toBe('2,400 cached (80%)');

    await wrapper.get('[data-testid="close-inspector-btn"]').trigger('click');
    await wrapper
      .get('[data-testid="open-run-fixture-run-rdu-001"]')
      .trigger('click');
    expect(
      wrapper.get('[data-testid="inspector-cache-telemetry"]').text(),
    ).toBe('Unavailable');
  });
});
