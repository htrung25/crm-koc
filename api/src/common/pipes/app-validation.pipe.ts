import {
  BadRequestException,
  HttpException,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';

export class DtoValidationException extends BadRequestException {
  constructor(
    base: HttpException,
    readonly validationErrors: ValidationError[],
  ) {
    super(base.getResponse());
  }
}

export class AppValidationPipe extends ValidationPipe {
  createExceptionFactory() {
    const defaultFactory = super.createExceptionFactory();
    return (errors: ValidationError[] = []) =>
      new DtoValidationException(
        defaultFactory(errors) as HttpException,
        errors,
      );
  }
}
