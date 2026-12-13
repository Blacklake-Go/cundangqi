import Screen from '../../../../Screen'
export default function Page(props: { params: Promise<Record<string,string>> }) {
 return <Screen id="ADMIN-SYS-005" params={props.params}/>
}
