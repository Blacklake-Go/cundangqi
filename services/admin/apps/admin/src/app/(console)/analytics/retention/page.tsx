import Screen from '../../../../Screen'
export default function Page(props: { params: Promise<Record<string,string>> }) {
 return <Screen id="ADMIN-DATA-002" params={props.params}/>
}
