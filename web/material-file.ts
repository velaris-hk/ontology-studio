export const asFile = async (f: File) =>
  new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: f.name, data: String(reader.result).split(',')[1] })
    reader.onerror = () => reject(Error('请重新选择文件'))
    reader.readAsDataURL(f)
  })
