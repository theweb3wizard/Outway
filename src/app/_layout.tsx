import '../global.css'

import { Stack } from 'expo-router'
import { AppProviders } from '@/features/core/data-access/app-providers'

export default function Layout() {
  return (
    <AppProviders>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#070A0F' } }} />
    </AppProviders>
  )
}
