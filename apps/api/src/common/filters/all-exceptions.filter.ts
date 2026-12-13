import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { redact, redactPath } from '../redact';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Something went wrong. Try again.';
    let code = 'INTERNAL_ERROR';
    const details: Record<string, unknown> = {};

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse() as any;
      message = body?.message ?? exception.message;
      code = body?.error ?? exception.name;
      // Field-level detail a form can show next to each field.
      for (const k of ['errors', 'missingDocs', 'shortfalls'] as const) {
        if (body && typeof body === 'object' && body[k] !== undefined) details[k] = body[k];
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        code = 'DUPLICATE';
        const target = (exception.meta?.target as string[] | undefined)?.join(', ') ?? 'value';
        message = `That ${target} is already in use.`;
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        code = 'NOT_FOUND';
        message = 'Record not found.';
      }
    }

    if (status >= 500) {
      this.logger.error(
        `${req.method} ${redactPath(req.url)} ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    res.status(status).json({
      statusCode: status,
      code,
      message,
      ...details,
      path: redactPath(req.url),
      timestamp: new Date().toISOString(),
      ...(process.env.NODE_ENV === 'development' && req.body
        ? { requestBody: redact(req.body) }
        : {}),
    });
  }
}
