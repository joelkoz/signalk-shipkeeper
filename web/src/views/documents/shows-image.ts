import { useEffect, useState } from 'react'
import { isRareImage } from '../../lib/files'

/** The browser's answers, which stay the same. */
const answers = new Map<string, boolean>()
/** Asks the browser which of two sources it would choose. Neither is fetched from anywhere. */
async function ask(type: string): Promise<void> {
  const source = Object.assign(document.createElement('source'), { type, srcset: 'data:,shown' })
  const image = Object.assign(document.createElement('img'), { src: 'data:,not-shown' })
  const picture = document.createElement('picture')
  picture.append(source, image)
  await new Promise((done) => setTimeout(done, 50))
  answers.set(type, image.currentSrc === source.srcset)
}

/** Whether this browser can show an image type. Undefined for the moment it takes to find out. */
export function useShowsImage(type: string | null): boolean | undefined {
  const [, setAnswered] = useState<string | null>(null)
  const known = type === null ? false : !isRareImage(type) || answers.get(type)
  useEffect(() => {
    if (known !== undefined) return
    let current = true
    void ask(type!).then(() => current && setAnswered(type))
    return () => void (current = false)
  }, [known, type])
  return known
}
