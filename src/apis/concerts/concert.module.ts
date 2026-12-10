import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Concert } from './entities/concert.entity';
import { ConcertUpvote } from './entities/concert-upvote.entity';
import { Genre } from './entities/genre.entity';
import { CatalogChangeProposal } from './entities/catalog-change-proposal.entity';
import { ConcertService } from './concert.service';
import { ConcertController, SitemapController } from './concert.controller';
import { AdminConcertController } from './admin-concert.controller';
import { AuthModule } from '../../auth/auth.module';
import { BandModule } from '../bands/band.module';
import { UserModule } from '../users/user.module';

import { ConcertBandLineup } from './entities/concert-band-lineup.entity';
import { ConcertSet } from './entities/concert-set.entity';
import { IngestionModule } from '../../ingestion/ingestion.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Concert,
      ConcertUpvote,
      ConcertBandLineup,
      ConcertSet,
      Genre,
      CatalogChangeProposal,
    ]),
    AuthModule,
    BandModule,
    UserModule,
    IngestionModule,
  ],
  controllers: [ConcertController, SitemapController, AdminConcertController],
  providers: [ConcertService],
})
export class ConcertModule {}
