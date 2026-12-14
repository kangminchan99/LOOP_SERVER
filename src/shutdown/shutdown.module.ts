import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ShutdownHttpInterceptor } from './shutdown-http';
import { ShutdownState } from './shutdown-state.service';

@Global()
@Module({
  providers: [
    ShutdownState,
    { provide: APP_INTERCEPTOR, useClass: ShutdownHttpInterceptor },
  ],
  exports: [ShutdownState],
})
export class ShutdownModule {}
