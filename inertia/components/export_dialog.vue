<script setup lang="ts">
/**
 * Download dialog for one of the Excel exports. The file is fetched
 * with a plain link (not Inertia) so the browser downloads it.
 */
import { computed, ref } from 'vue'
import { FileSpreadsheet } from 'lucide-vue-next'
import type { EntrepotOption } from '~/lib/entrepots'

const props = defineProps<{
  title: string
  description: string
  url: string
  dateLabel: string
  /** Shows an optional start date, sent as `from`. */
  fromLabel?: string
  withEntrepot?: boolean
  entrepots?: EntrepotOption[]
}>()

function today() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const dialog = ref<HTMLDialogElement>()
const date = ref(today())
const from = ref('')
const entrepot = ref<string>('')

const href = computed(() => {
  const qs = new URLSearchParams()
  if (props.fromLabel && from.value) qs.set('from', from.value)
  if (date.value) qs.set('date', date.value)
  if (props.withEntrepot && entrepot.value) qs.set('entrepot', entrepot.value)
  return `${props.url}?${qs.toString()}`
})

defineExpose({
  open: () => {
    date.value = today()
    from.value = ''
    dialog.value?.showModal()
  },
})
</script>

<template>
  <dialog ref="dialog" class="dialog" @click.self="dialog?.close()">
    <h2 class="dialog__title">{{ title }}</h2>
    <p class="dialog__text">{{ description }}</p>
    <div class="dialog__body">
      <div v-if="fromLabel" class="field">
        <label class="field__label" :for="`${url}-from`">{{ fromLabel }}</label>
        <input :id="`${url}-from`" v-model="from" type="date" class="field__input" />
      </div>
      <div class="field">
        <label class="field__label" :for="`${url}-date`">{{ dateLabel }}</label>
        <input :id="`${url}-date`" v-model="date" type="date" class="field__input" />
      </div>
      <div v-if="withEntrepot" class="field">
        <label class="field__label" :for="`${url}-entrepot`">Entrepôt</label>
        <select :id="`${url}-entrepot`" v-model="entrepot" class="field__input">
          <option value="">Tous les entrepôts</option>
          <option v-for="e in entrepots" :key="e.value" :value="String(e.value)">
            {{ e.label }}
          </option>
        </select>
      </div>
    </div>
    <div class="dialog__actions">
      <button type="button" class="btn btn--secondary" @click="dialog?.close()">Fermer</button>
      <a :href="href" class="btn btn--primary" download @click="dialog?.close()">
        <FileSpreadsheet :size="16" /> Télécharger
      </a>
    </div>
  </dialog>
</template>
