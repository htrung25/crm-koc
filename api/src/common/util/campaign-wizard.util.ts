import { CAMPAIGN_WIZARD_STEPS } from '../../module/brand/constants/campaign.constants';

export function campaignWizardStep(fieldPath: string): number | null {
  return CAMPAIGN_WIZARD_STEPS[fieldPath.split(/[.[]/)[0]] ?? null;
}
