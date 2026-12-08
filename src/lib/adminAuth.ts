import { cache } from 'react'
import { getAuthenticatedUser } from '@/lib/authenticated-user'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

type AdminCustomer = {
  customer_id: string
  email: string | null
  display_name: string | null
  role: 'customer' | 'admin'
}

export async function getAuthenticatedCustomer(): Promise<AdminCustomer | null> {
  const user = await getAuthenticatedUser()

  if (!user) return null

  const { data, error } = await supabaseAdmin
    .from('customers')
    .select('customer_id, email, display_name, role')
    .eq('auth_user_id', user.id)
    .maybeSingle()

  if (error || !data?.customer_id) return null
  return data as AdminCustomer
}

// Share the verified identity between the layout and page within this render only.
export const requireAdminCustomer = cache(async (): Promise<AdminCustomer | null> => {
  const customer = await getAuthenticatedCustomer()
  if (!customer || customer.role !== 'admin') return null
  return customer
})
