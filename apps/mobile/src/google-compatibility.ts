import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
} from '@react-native-google-signin/google-signin';
import { runGoogleProbe } from './google-check';
import type { GoogleDiagnosticEvent } from './google-check';
export async function checkGoogleCompatibility(
  diagnostics?: (event: GoogleDiagnosticEvent) => void,
) {
  return runGoogleProbe(
    {
      configure: (webClientId) => GoogleSignin.configure({ webClientId, offlineAccess: false }),
      hasPlayServices: () => GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true }),
      signIn: async () => {
        const response = await GoogleSignin.signIn();
        // Immediately reduce SDK data to booleans; never display, log, transmit, decode or persist identities/tokens.
        return isSuccessResponse(response)
          ? { cancelled: false, idTokenReceived: Boolean(response.data.idToken) }
          : { cancelled: true, idTokenReceived: false };
      },
      signOut: () => GoogleSignin.signOut(), // Clear only this app's SDK sign-in; never revoke the account.
      errorCode: (error) => (isErrorWithCode(error) ? error.code : undefined),
    },
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    diagnostics,
  );
}
