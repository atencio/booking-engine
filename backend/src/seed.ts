import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { SeederService } from './events/seeder.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  await app.get(SeederService).run();
  await app.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
