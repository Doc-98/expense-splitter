import { useSafeBack } from '../lib/useSafeBack'
import { usePageArrived } from '../lib/usePageArrived'
import AboutSection from '../components/AboutSection'
import BackButton from '../components/BackButton'

export default function About() {
  usePageArrived()
  const goBack = useSafeBack('/')

  return (
    <div className="page">
      <header className="page-header">
        <BackButton onClick={goBack} />
        <h1>About</h1>
      </header>

      <AboutSection />
    </div>
  )
}
