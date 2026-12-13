import { Suspense } from 'react'
import SignIn from '../SignIn'
export default function Missing() {
  return (
    <Suspense>
      <SignIn path="/404" />
    </Suspense>
  )
}
