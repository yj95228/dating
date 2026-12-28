import type { ImgHTMLAttributes } from 'react'
import { usePhotoSource } from '@/lib/privatePhoto'
export default function PrivatePhoto({ src, ...props }: ImgHTMLAttributes<HTMLImageElement>) {
  const resolved = usePhotoSource(src)
  return <img {...props} src={resolved} alt={props.alt ?? '사진'} />
}
