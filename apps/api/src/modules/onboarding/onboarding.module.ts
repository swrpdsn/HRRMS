import { Module } from '@nestjs/common';
import { OnboardingService } from './onboarding.service';
import { JoinController, OnboardingController } from './onboarding.controller';
import { CodeSender } from './code-sender';

@Module({ providers: [OnboardingService, CodeSender], controllers: [OnboardingController, JoinController] })
export class OnboardingModule {}
