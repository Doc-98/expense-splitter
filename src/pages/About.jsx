import { useSafeBack } from '../lib/useSafeBack'
import AboutSection from '../components/AboutSection'
import BackButton from '../components/BackButton'

export default function About() {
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
