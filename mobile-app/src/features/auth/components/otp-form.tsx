import { zodResolver } from '@hookform/resolvers/zod';
import { router } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Alert, View } from 'react-native';

import { toApiError } from '@/shared/api';
import { useTheme } from '@/shared/theme';
import { Button, OtpInput } from '@/shared/ui';

import { useResendOtp, useVerifyOtp } from '@/features/auth/hooks/use-auth';
import {
  verifyOtpSchema,
  type VerifyOtpInput,
} from '@/features/auth/model/schemas';

import { FormError } from '@/features/auth/components/form-error';

export function OtpForm({ email }: { email: string }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const verifyOtp = useVerifyOtp();
  const resendOtp = useResendOtp();

  const { control, handleSubmit, formState } = useForm<VerifyOtpInput>({
    resolver: zodResolver(verifyOtpSchema),
    defaultValues: { email, otp: '' },
  });

  const submit = handleSubmit((values) => verifyOtp.mutate(values));

  // 401: thử thách OTP đã hết hạn, chỉ đăng nhập lại mới mở được mã mới.
  const resend = () =>
    resendOtp.mutate(email, {
      onError: (error) => {
        if (toApiError(error).status !== 401) return;
        Alert.alert(t('auth.otp.expired'));
        router.replace('/sign-in');
      },
    });

  return (
    <View style={{ gap: spacing.md }}>
      <Controller
        control={control}
        name="otp"
        render={({ field }) => (
          <OtpInput
            label={t('auth.otp.code')}
            length={6}
            autoFocus
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={
              formState.errors.otp && t(formState.errors.otp.message ?? '')
            }
          />
        )}
      />
      <FormError error={verifyOtp.error ?? resendOtp.error} />
      <Button
        title={t('auth.otp.submit')}
        loading={verifyOtp.isPending}
        onPress={submit}
      />
      <Button
        title={t('auth.otp.resend')}
        variant="ghost"
        loading={resendOtp.isPending}
        onPress={resend}
      />
    </View>
  );
}
