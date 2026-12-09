import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ValidationError,
} from '@nestjs/common';
import { EBusinessCode } from '../enum/business-code.enum';
import { HttpExceptionFilter } from './http-exception.filter';
import { DtoValidationException } from '../pipes/app-validation.pipe';
import { CampaignIssue } from '../../module/brand/interfaces/campaign.interfaces';
import { campaignWizardStep } from '../util/campaign-wizard.util';

@Catch(DtoValidationException)
export class CampaignValidationFilter extends HttpExceptionFilter {
  catch(exception: DtoValidationException, host: ArgumentsHost): void {
    const { message } = exception.getResponse() as { message: string[] };
    super.catch(
      new BadRequestException({
        businessCode: EBusinessCode.UNKNOWN_ERROR,
        message,
        errors: toIssues(exception.validationErrors),
      }),
      host,
    );
  }
}

function toIssues(errors: ValidationError[], parent = ''): CampaignIssue[] {
  return errors.flatMap((error) => {
    const fieldPath = !parent
      ? error.property
      : /^\d+$/.test(error.property)
        ? `${parent}[${error.property}]`
        : `${parent}.${error.property}`;
    return [
      ...Object.entries(error.constraints ?? {}).map(([code, text]) => ({
        code,
        fieldPath,
        message: text,
        metadata: error.contexts?.[code] as Record<string, unknown> | undefined,
        wizardStep: campaignWizardStep(fieldPath),
      })),
      ...toIssues(error.children ?? [], fieldPath),
    ];
  });
}
