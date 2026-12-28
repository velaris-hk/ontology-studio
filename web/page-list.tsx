import { searchText } from './i18n/locale.ts'
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

// The parent supplies already-authorized rows. Keep the full set available to actions and deep links.
export function usePage<T>(
  items: T[],
  name: string,
  describe?: (item: T) => string,
  size = 10,
  scope = '',
  initialRow = 0,
) {
  const [cursor, go] = useState({ scope, index: Math.max(0, Math.floor(initialRow / size)), search: '' })
  const { index, search } = cursor.scope === scope ? cursor : { index: 0, search: '' }
  const needle = search.trim().toLowerCase()
  const matching =
    describe && needle ? items.filter((row) => searchText(describe(row)).includes(needle)) : items
  const count = matching.length
  const pages = Math.ceil(count / size)
  const page = Math.max(0, Math.min(pages - 1, index))
  const start = page * size
  const controls =
    items.length > size || search ? (
      <div className="list-page" role="group" aria-label={name + '分页'}>
        {describe && (
          <input
            type="search"
            placeholder={'搜索' + name}
            aria-label={'搜索' + name}
            value={search}
            onChange={(e) => {
              go({ scope, index: 0, search: e.target.value })
            }}
          />
        )}
        <span role="status">
          {count ? `${start + 1}–${Math.min(start + size, count)} / ${count}` : '没有匹配记录'}
        </span>
        <button
          type="button"
          aria-label={name + '上一页'}
          disabled={!page}
          onClick={() => go({ scope, search, index: page - 1 })}
        >
          <ChevronLeft size={15} />
        </button>
        <button
          type="button"
          aria-label={name + '下一页'}
          disabled={page >= pages - 1}
          onClick={() => go({ scope, search, index: page + 1 })}
        >
          <ChevronRight size={15} />
        </button>
      </div>
    ) : null
  return { rows: matching.slice(start, start + size), controls }
}
