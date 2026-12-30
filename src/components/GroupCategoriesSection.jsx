import { useCallback, useEffect, useId, useState } from 'react'
import { useParams } from 'react-router-dom'
import { fetchCategories, addCategory, renameCategory, deleteCategory, updateCategoryColor } from '../lib/categories'
import { CATEGORY_COLORS, categoryColor } from '../lib/categoryPalette'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { groupCategoriesCache } from '../lib/groupCategoriesCache'
import ColorSwatchPicker from './ColorSwatchPicker'
import { Card, Failed, Fold, NameField, Note, Unfolds, Words } from './SettingsParts'
import { PlusIcon } from './icons'
import ConfirmSheet from './ConfirmSheet'
import { useConfirm } from '../lib/useConfirm'
import { isNavigatorOnline, OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'

// Group settings > Categories: each one unfolds into its name and its color.
export default function GroupCategoriesSection() {
  const { groupId } = useParams()
  const { isOnline } = useOnlineStatus()
  const { confirm, sheetProps: confirmSheet } = useConfirm()

  // Seeded straight from groupCategoriesCache when there's anything there
  // — either a prefetch fired the instant the group page's own Settings
  // (gear) icon was clicked (see prefetchGroupSettings.js/GroupView.jsx)
  // or a previous visit this session.
  const [categories, setCategories] = useState(() => groupCategoriesCache.get(groupId) ?? [])
  const [error, setError] = useState(null)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategoryColor, setNewCategoryColor] = useState(CATEGORY_COLORS[0])
  const [adding, setAdding] = useState(false)
  // A category's id, 'new' for the one being added, or null.
  const [openId, setOpenId] = useState(null)
  const newId = useId()

  const loadCategories = useCallback(async () => {
    try {
      const data = await fetchCategories(groupId)
      setCategories(data)
      groupCategoriesCache.set(groupId, data)
    } catch (err) {
      // Keeps whatever's on screen (the cached list, if any) rather than
      // looking like the group has no categories.
      setError(`Couldn't load categories: ${loadErrorMessage(err)}`)
    }
  }, [groupId])

  useEffect(() => {
    if (!isOnline) return
    loadCategories()
  }, [isOnline, loadCategories])

  async function submitAddCategory(e) {
    e.preventDefault()
    if (!newCategoryName.trim() || adding || !isOnline) return
    setError(null)
    setAdding(true)
    try {
      await addCategory(groupId, newCategoryName.trim(), newCategoryColor)
      setNewCategoryName('')
      setOpenId(null)
      loadCategories()
    } catch (err) {
      setError(err.message)
    } finally {
      setAdding(false)
    }
  }

  async function saveName(categoryId, name) {
    setError(null)
    try {
      await renameCategory(categoryId, name)
      loadCategories()
    } catch (err) {
      setError(err.message)
    }
  }

  // Shown and saved at once: picking another undoes it.
  async function handleCategoryColorChange(categoryId, color) {
    setError(null)
    const previous = categories
    const optimistic = categories.map((c) => (c.id === categoryId ? { ...c, color } : c))
    setCategories(optimistic)
    groupCategoriesCache.set(groupId, optimistic)
    try {
      await updateCategoryColor(categoryId, color)
    } catch (err) {
      setCategories(previous)
      groupCategoriesCache.set(groupId, previous)
      setError(err.message)
    }
  }

  async function handleDeleteCategory(category) {
    const confirmed = await confirm({
      title: `Delete "${category.name}"?`,
      body: 'Any bills or items tagged with it become uncategorized. Nothing about them is deleted.',
      confirmLabel: 'Delete',
    })
    if (!confirmed) return
    // It may have gone while the question was there.
    if (!isNavigatorOnline()) return setError(OFFLINE_READ_ONLY_MESSAGE)
    setError(null)
    try {
      await deleteCategory(category.id)
      loadCategories()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <Card as="ul">
        {categories.map((cat) => (
          <li key={cat.id}>
            <Unfolds
              open={openId === cat.id}
              onToggle={() => setOpenId(openId === cat.id ? null : cat.id)}
              label={cat.name}
              line={
                <>
                  <span className="category-dot" style={{ background: categoryColor(cat.color) }} />
                  <Words label={cat.name} />
                </>
              }
            >
              <NameField
                label="Name"
                saveLabel={`Save ${cat.name}'s name`}
                saved={cat.name}
                disabled={!isOnline}
                onSave={(name) => saveName(cat.id, name)}
              />
              <ColorSwatchPicker value={cat.color} disabled={!isOnline} onChange={(color) => handleCategoryColorChange(cat.id, color)} />
              <div className="set-buttons">
                <button type="button" className="set-small is-warn" disabled={!isOnline} onClick={() => handleDeleteCategory(cat)}>
                  Delete
                </button>
              </div>
            </Unfolds>
          </li>
        ))}
        <li>
          <button
            type="button"
            className="set-line set-action"
            aria-expanded={openId === 'new'}
            aria-controls={newId}
            disabled={!isOnline}
            onClick={() => setOpenId(openId === 'new' ? null : 'new')}
          >
            <PlusIcon size={16} />
            Add a category
          </button>
          <Fold open={openId === 'new'} id={newId}>
            <form onSubmit={submitAddCategory} className="set-under">
              <label className="set-text">
                <span className="set-sub">Name</span>
                <input
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  aria-label="Name of the new category"
                  maxLength={80}
                />
              </label>
              <ColorSwatchPicker value={newCategoryColor} onChange={setNewCategoryColor} />
              <button type="submit" className="set-main" disabled={!newCategoryName.trim() || adding || !isOnline}>
                Add category
              </button>
            </form>
          </Fold>
        </li>
      </Card>
      <Failed>{error}</Failed>
      <Note>For a whole bill, or for a single item on it. Group stats show what goes where.</Note>
      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </>
  )
}
