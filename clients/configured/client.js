import axios from 'axios'
export default axios.create({
  adapter: 'fetch',
  withCredentials: false,
  withXSRFToken: false,
  fetchOptions: { redirect: 'error' },
})
