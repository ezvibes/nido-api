import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Concert } from './entities/concert.entity';
import { ConcertUpvote } from './entities/concert-upvote.entity';
import { Genre } from './entities/genre.entity';
import { CatalogChangeProposal } from './entities/catalog-change-proposal.entity';
import { CatalogSource } from './entities/catalog-source.entity';
import { ConcertService } from './concert.service';
import { ConcertController, SitemapController } from './concert.controller';
import { AdminConcertController } from './admin-concert.controller';
import { AdminProposalController } from './admin-proposal.controller';
import { AuthModule } from '../../auth/auth.module';
import { BandModule } from '../bands/band.module';
import { UserModule } from '../users/user.module';

import { ConcertBandLineup } from './entities/concert-band-lineup.entity';
import { ConcertSet } from './entities/concert-set.entity';
import { IngestionModule } from '../../ingestion/ingestion.module';
import { ConcertSyncModule } from '../../concert-sync/concert-sync.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Concert,
      ConcertUpvote,
      ConcertBandLineup,
      ConcertSet,
      Genre,
      CatalogChangeProposal,
      CatalogSource,
    ]),
    AuthModule,
    BandModule,
    UserModule,
    IngestionModule,
    ConcertSyncModule,
  ],
  controllers: [
    ConcertController,
    SitemapController,
    AdminConcertController,
    AdminProposalController,
  ],
  providers: [ConcertService],
})
export class ConcertModule {}
