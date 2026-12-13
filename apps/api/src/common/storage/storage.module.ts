import { Global, Module } from '@nestjs/common';
import { SelfieStorageService } from './selfie-storage.service';

@Global()
@Module({ providers: [SelfieStorageService], exports: [SelfieStorageService] })
export class StorageModule {}
