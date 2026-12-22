import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Concert } from '../apis/concerts/entities/concert.entity';
import { ConcertBandLineup } from '../apis/concerts/entities/concert-band-lineup.entity';
import { Band } from '../apis/bands/entities/band.entity';
import { ConcertUpload } from '../ingestion/entities/concert-upload.entity';
import { NewsletterController } from './newsletter.controller';
import { NewsletterService } from './newsletter.service';
import { NewsletterCatalogService } from './newsletter-catalog.service';
import { BeehiivService } from './beehiiv.service';
import { BeehiivMcpService } from './beehiiv-mcp.service';
import { AuthModule } from '../auth/auth.module';
import { NewsletterAgentToolRegistry } from './agent/newsletter-agent-tool-registry.service';
import { TicketUrlVerificationService } from './ticket-url-verification.service';
import { NewsletterCoBillService } from './newsletter-co-bill.service';
import { NewsletterDistributionAuditorService } from './newsletter-distribution-auditor.service';
import { NewsletterLineupHarvesterService } from './newsletter-lineup-harvester.service';
import { NewsletterFeedbackLoopService } from './newsletter-feedback-loop.service';
import { WeeklyContentBriefService } from './weekly-content-brief.service';
import { SocialConceptGeneratorService } from './social-concept-generator.service';
import { VenueScoutCoBillCacheService } from './venue-scout-co-bill-cache.service';
import { AgentSession } from '../apis/agents/entities/agent-session.entity';
import { AgentMemory } from '../apis/agents/entities/agent-memory.entity';
import { AgentApprovalRequest } from '../apis/agents/entities/agent-approval-request.entity';
import { CatalogChangeProposal } from '../apis/concerts/entities/catalog-change-proposal.entity';
import { CatalogSource } from '../apis/concerts/entities/catalog-source.entity';
import { TypeOrmSessionService } from '../apis/agents/session/typeorm-session.service';
import { InstagramModule } from '../instagram/instagram.module';
import { ConcertSyncModule } from '../concert-sync/concert-sync.module';
import { NewsletterEdition } from './entities/newsletter-edition.entity';
import { PriorWeekRundownService } from './prior-week-rundown.service';
import { EditorialPreferencesService } from './editorial-preferences.service';
import { SundayCatalogIntelligenceWorkflowService } from './sunday-catalog-intelligence.workflow';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Concert,
      ConcertBandLineup,
      AgentSession,
      AgentMemory,
      AgentApprovalRequest,
      CatalogChangeProposal,
      CatalogSource,
      Band,
      ConcertUpload,
      NewsletterEdition,
    ]),
    AuthModule,
    InstagramModule,
    ConcertSyncModule,
  ],
  controllers: [NewsletterController],
  providers: [
    NewsletterService,
    NewsletterCatalogService,
    NewsletterCoBillService,
    NewsletterAgentToolRegistry,
    BeehiivService,
    BeehiivMcpService,
    TicketUrlVerificationService,
    NewsletterDistributionAuditorService,
    NewsletterLineupHarvesterService,
    NewsletterFeedbackLoopService,
    WeeklyContentBriefService,
    SocialConceptGeneratorService,
    VenueScoutCoBillCacheService,
    TypeOrmSessionService,
    PriorWeekRundownService,
    EditorialPreferencesService,
    SundayCatalogIntelligenceWorkflowService,
  ],
  exports: [
    NewsletterService,
    NewsletterCatalogService,
    NewsletterCoBillService,
    NewsletterAgentToolRegistry,
    BeehiivService,
    BeehiivMcpService,
    TicketUrlVerificationService,
    NewsletterDistributionAuditorService,
    NewsletterLineupHarvesterService,
    NewsletterFeedbackLoopService,
    WeeklyContentBriefService,
    SocialConceptGeneratorService,
    VenueScoutCoBillCacheService,
    TypeOrmSessionService,
    PriorWeekRundownService,
    EditorialPreferencesService,
    SundayCatalogIntelligenceWorkflowService,
  ],
})
export class NewsletterModule {}
