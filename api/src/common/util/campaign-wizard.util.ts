import { UnprocessableEntityException } from '@nestjs/common';
import { EBusinessCode } from '../enum/business-code.enum';
import { CAMPAIGN_WIZARD_STEPS } from '../../module/brand/constants/campaign.constants';

export function campaignWizardStep(fieldPath: string): number | null {
  return CAMPAIGN_WIZARD_STEPS[fieldPath.split(/[.[]/)[0]] ?? null;
}

// 7011 dùng chung cho PATCH field core và asset core khi APPROVED.
export function coreFieldLockedError(
  fieldPaths: string[],
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    businessCode: EBusinessCode.CAMPAIGN_CORE_FIELD_LOCKED,
    message: 'these fields require re-approval',
    errors: fieldPaths.map((fieldPath) => ({
      code: 'CAMPAIGN_CORE_FIELD_LOCKED',
      fieldPath,
      message: 'changing this field requires re-approval',
      wizardStep: campaignWizardStep(fieldPath),
    })),
  });
}
