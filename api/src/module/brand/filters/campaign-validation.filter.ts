import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ValidationError,
} from '@nestjs/common';
import { EBusinessCode } from '../../../common/enum/business-code.enum';
import { HttpExceptionFilter } from '../../../common/filters/http-exception.filter';
import { DtoValidationException } from '../../../common/pipes/app-validation.pipe';
import { CAMPAIGN_WIZARD_STEPS } from '../constants/campaign.constants';
import { CampaignIssue } from '../interfaces/campaign.interfaces';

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
        wizardStep: CAMPAIGN_WIZARD_STEPS[fieldPath.split(/[.[]/)[0]] ?? null,
      })),
      ...toIssues(error.children ?? [], fieldPath),
    ];
  });
}
