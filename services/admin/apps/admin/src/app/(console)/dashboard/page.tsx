import Screen from '../../../Screen'
export default function Page(props: { params: Promise<Record<string,string>> }) {
 return <Screen id="ADMIN-DASH-001" params={props.params}/>
}
