import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
const PREFIX = 'private-photo:'
const BUCKET = 'introducer-photos'
export const privatePhotoPath = (ref: string) => ref.startsWith(PREFIX) ? ref.slice(PREFIX.length) : null

export async function readPhotoBlob(ref: string): Promise<Blob> {
  const path = privatePhotoPath(ref)
  if (path !== null) {
    const { data, error } = await supabase.storage.from(BUCKET).download(path)
    if (error || !data) throw Error('사진을 불러오지 못했어요.')
    return data
  }
  const response = await fetch(ref)
  if (!response.ok) throw Error('사진을 불러오지 못했어요.')
  return response.blob()
}
export function usePhotoSource(ref?: string): string | undefined {
  const [resolved, setResolved] = useState<{ ref: string; url: string } | null>(null)
  useEffect(() => {
    if (!ref || privatePhotoPath(ref) === null) return
    let alive = true
    let url: string | undefined
    void readPhotoBlob(ref).then(blob => {
      if (!alive) return
      url = URL.createObjectURL(blob)
      setResolved({ ref, url })
    }).catch(() => { /* Keep the avatar fallback; retry on remount. */ })
    return () => { alive = false; if (url) URL.revokeObjectURL(url) }
  }, [ref])
  if (!ref || privatePhotoPath(ref) === null) return ref
  return resolved?.ref === ref ? resolved.url : undefined
}

export async function removePrivatePhotos(refs: string[]): Promise<void> {
  const paths = refs.map(privatePhotoPath).filter((path): path is string => path !== null)
  if (!paths.length) return
  const { error } = await supabase.storage.from(BUCKET).remove(paths)
  if (error) throw Error('비공개 사진 파일을 삭제하지 못했어요. 운영자 확인이 필요해요.')
}
