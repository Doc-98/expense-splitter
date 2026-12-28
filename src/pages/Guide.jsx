import { useSafeBack } from '../lib/useSafeBack'
import { usePageArrived } from '../lib/usePageArrived'
import GuideSection from '../components/GuideSection'
import BackButton from '../components/BackButton'

export default function Guide() {
  usePageArrived()
  const goBack = useSafeBack('/')

  return (
    <div className="page">
      <header className="page-header">
        <BackButton onClick={goBack} />
        <h1>How to use Spesa</h1>
      </header>

      <GuideSection />
    </div>
  )
}
